-- 설명: 포털 전용 회원 관리 및 관리자 승인 시스템을 위한 독립 테이블 및 보안 정책 생성

-- 1. 보안 도우미 함수를 격리하기 위한 비공개 스키마 생성
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

-- 2. 포털 전용 회원 테이블 생성 (기존 주간회의 테이블과 완전 분리)
CREATE TABLE IF NOT EXISTS public.portal_members (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 설명: 승인 상태 및 가입일 기준 조회 성능 향상을 위한 인덱스 생성
CREATE INDEX IF NOT EXISTS idx_portal_members_status ON public.portal_members (status);
CREATE INDEX IF NOT EXISTS idx_portal_members_created_at ON public.portal_members (created_at DESC);

-- 3. updated_at 자동 갱신 함수 및 트리거
CREATE OR REPLACE FUNCTION private.set_portal_members_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_portal_members_updated_at ON public.portal_members;
CREATE TRIGGER trg_portal_members_updated_at
  BEFORE UPDATE ON public.portal_members
  FOR EACH ROW
  EXECUTE FUNCTION private.set_portal_members_updated_at();

-- 4. 현재 로그인 사용자가 승인된 포털 관리자인지 확인하는 보안 함수
CREATE OR REPLACE FUNCTION private.is_portal_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.portal_members
    WHERE id = (SELECT auth.uid())
      AND role = 'admin'
      AND status = 'approved'
  );
$$;

REVOKE EXECUTE ON FUNCTION private.is_portal_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_portal_admin() TO authenticated;

-- 5. 포털 회원가입 시 portal_members에 승인 대기 상태로 자동 등록하는 트리거 함수
-- 설명: 기존 주간회의 트리거(on_auth_user_created)는 건드리지 않고 별도 트리거로 동작
CREATE OR REPLACE FUNCTION private.handle_new_portal_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name TEXT;
  v_department TEXT;
BEGIN
  IF NEW.raw_user_meta_data->>'portal_signup' = 'true' THEN
    v_full_name := COALESCE(
      NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
      split_part(NEW.email, '@', 1)
    );
    v_department := COALESCE(TRIM(NEW.raw_user_meta_data->>'department'), '');

    INSERT INTO public.portal_members (id, email, full_name, department, role, status)
    VALUES (NEW.id, NEW.email, v_full_name, v_department, 'member', 'pending')
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.handle_new_portal_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_portal ON auth.users;
CREATE TRIGGER on_auth_user_created_portal
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.handle_new_portal_user();

-- 6. 권한 부여 및 행 수준 보안(RLS) 정책 설정
REVOKE ALL ON TABLE public.portal_members FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.portal_members TO authenticated;
GRANT ALL ON TABLE public.portal_members TO service_role;

ALTER TABLE public.portal_members ENABLE ROW LEVEL SECURITY;

-- 설명: 본인의 정보 또는 승인된 관리자만 조회 가능
DROP POLICY IF EXISTS "portal_members_select_own_or_admin" ON public.portal_members;
CREATE POLICY "portal_members_select_own_or_admin"
  ON public.portal_members FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = id OR (SELECT private.is_portal_admin()));

-- 설명: 신규 등록 시 본인의 계정에 한해 일반회원(member) 및 승인 대기(pending) 상태로만 삽입 가능
DROP POLICY IF EXISTS "portal_members_insert_own_pending" ON public.portal_members;
CREATE POLICY "portal_members_insert_own_pending"
  ON public.portal_members FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = id
    AND role = 'member'
    AND status = 'pending'
    AND approved_by IS NULL
    AND approved_at IS NULL
  );

-- 설명: 승인/거절 및 권한 변경은 승인된 관리자만 가능
DROP POLICY IF EXISTS "portal_members_update_admin_only" ON public.portal_members;
CREATE POLICY "portal_members_update_admin_only"
  ON public.portal_members FOR UPDATE TO authenticated
  USING ((SELECT private.is_portal_admin()))
  WITH CHECK ((SELECT private.is_portal_admin()));

-- 설명: 회원 삭제는 승인된 관리자만 가능하되 본인 계정은 삭제 불가
DROP POLICY IF EXISTS "portal_members_delete_admin_only" ON public.portal_members;
CREATE POLICY "portal_members_delete_admin_only"
  ON public.portal_members FOR DELETE TO authenticated
  USING ((SELECT private.is_portal_admin()) AND id <> (SELECT auth.uid()));

-- 7. 초기 관리자 계정 시딩 (kim.juno77@gmail.com)
INSERT INTO public.portal_members (id, email, full_name, department, role, status, approved_at)
SELECT
  u.id,
  u.email,
  COALESCE(NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''), '관리자'),
  '관리팀',
  'admin',
  'approved',
  NOW()
FROM auth.users u
WHERE u.email = 'kim.juno77@gmail.com'
ON CONFLICT (id) DO UPDATE
  SET role = 'admin',
      status = 'approved',
      approved_at = COALESCE(public.portal_members.approved_at, NOW());
