// 설명: 플랜트 엔지니어링 포털 전용 Supabase 인증, 회원가입, 관리자 승인 제어 모듈
(function () {
    'use strict';

    // 설명: 연결할 Supabase 프로젝트 URL 및 공개용 Publishable Key
    const SUPABASE_URL = 'https://qlvnroublnpotfukedji.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_1lBfOK8v6kgJKgz1T5Yc9w_gwq_yUpi';
    // 설명: file:// 등 로컬 실행 시 비밀번호 재설정 메일 링크가 돌아올 기본 포털 URL
    const DEFAULT_PORTAL_REDIRECT_URL = 'https://kimjuno77-cell.github.io/itstool/';

    // 설명: 전역 상태 변수
    let supabaseClient = null;
    let currentUser = null;
    let currentProfile = null;
    let currentAdminFilter = 'all';
    let cachedAdminMembers = [];
    let isHandlingAuthEvent = false;
    let isRecoveryMode = false;

    // 설명: DOM 요소 조회 헬퍼
    function el(id) {
        return document.getElementById(id);
    }

    // 설명: URL 해시 또는 쿼리에 비밀번호 복구 토큰이 포함되어 있는지 확인
    function hasRecoveryTokenInUrl() {
        const hash = window.location.hash || '';
        const searchParams = new URLSearchParams(window.location.search || '');
        return hash.includes('type=recovery') || searchParams.get('type') === 'recovery';
    }

    // 설명: XSS 공격 방지를 위한 HTML 특수문자 이스케이프 함수
    function escapeHtml(text) {
        if (text === null || text === undefined) return '';
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // 설명: 날짜 문자열을 한국어 형식(YYYY-MM-DD HH:mm)으로 변환
    function formatDateTime(isoString) {
        if (!isoString) return '-';
        const date = new Date(isoString);
        if (Number.isNaN(date.getTime())) return '-';
        const yyyy = date.getFullYear();
        const mm = String(date.getMonth() + 1).padStart(2, '0');
        const dd = String(date.getDate()).padStart(2, '0');
        const hh = String(date.getHours()).padStart(2, '0');
        const min = String(date.getMinutes()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
    }

    // 설명: Supabase Auth 오류 메시지를 이해하기 쉬운 한국어 안내로 변환
    function translateAuthError(error) {
        if (!error) return '알 수 없는 오류가 발생했습니다.';
        const msg = (error.message || '').toLowerCase();

        if (msg.includes('invalid login credentials')) {
            return '이메일 또는 비밀번호가 올바르지 않습니다.';
        }
        if (msg.includes('email not confirmed')) {
            return '이메일 인증이 아직 완료되지 않았습니다. 수신된 인증 메일의 링크를 확인해 주세요.';
        }
        if (msg.includes('user already registered') || msg.includes('already been registered')) {
            return '이미 등록된 이메일입니다. 로그인 탭에서 기존 계정으로 로그인해 주세요.';
        }
        if (msg.includes('password should be at least')) {
            return '비밀번호는 최소 8자 이상이어야 합니다.';
        }
        if (msg.includes('too many requests') || msg.includes('rate limit')) {
            return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
        }
        if (msg.includes('network') || msg.includes('fetch')) {
            return '네트워크 연결이 원활하지 않습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
        }
        return error.message || '처리 중 오류가 발생했습니다.';
    }

    // 설명: 인증 폼 상단 알림 메시지 표시/숨김
    function showAuthAlert(type, message) {
        const alertBox = el('auth-alert-box');
        if (!alertBox) return;

        if (!message) {
            alertBox.className = 'auth-alert';
            alertBox.textContent = '';
            alertBox.style.display = 'none';
            return;
        }

        alertBox.className = `auth-alert ${type === 'success' ? 'success' : 'error'}`;
        alertBox.textContent = message;
        alertBox.style.display = 'block';
    }

    // 설명: 기존 주간회의 계정 등 포털 프로필 신청 화면 알림 표시
    function showApplyAlert(type, message) {
        const alertBox = el('apply-alert-box');
        if (!alertBox) return;

        if (!message) {
            alertBox.className = 'auth-alert';
            alertBox.textContent = '';
            alertBox.style.display = 'none';
            return;
        }

        alertBox.className = `auth-alert ${type === 'success' ? 'success' : 'error'}`;
        alertBox.textContent = message;
        alertBox.style.display = 'block';
    }

    // 설명: 비밀번호 재설정 요청 화면 알림 표시
    function showForgotAlert(type, message) {
        const alertBox = el('forgot-alert-box');
        if (!alertBox) return;

        if (!message) {
            alertBox.className = 'auth-alert';
            alertBox.textContent = '';
            alertBox.style.display = 'none';
            return;
        }

        alertBox.className = `auth-alert ${type === 'success' ? 'success' : 'error'}`;
        alertBox.textContent = message;
        alertBox.style.display = 'block';
    }

    // 설명: 새 비밀번호 설정 화면 알림 표시
    function showResetAlert(type, message) {
        const alertBox = el('reset-alert-box');
        if (!alertBox) return;

        if (!message) {
            alertBox.className = 'auth-alert';
            alertBox.textContent = '';
            alertBox.style.display = 'none';
            return;
        }

        alertBox.className = `auth-alert ${type === 'success' ? 'success' : 'error'}`;
        alertBox.textContent = message;
        alertBox.style.display = 'block';
    }

    // 설명: 인증 상태에 따라 게이트 오버레이와 포털 본문 표시 전환
    function renderAuthState(state, profile = null, customMessage = '') {
        const overlay = el('auth-gate-overlay');
        const viewLoading = el('auth-view-loading');
        const viewForms = el('auth-view-forms');
        const viewApply = el('auth-view-apply');
        const viewPending = el('auth-view-pending');
        const viewRejected = el('auth-view-rejected');
        const viewForgot = el('auth-view-forgot');
        const viewResetPassword = el('auth-view-reset-password');
        const adminBtn = el('admin-panel-btn');

        // 설명: 모든 내부 뷰를 먼저 숨김 처리
        [viewLoading, viewForms, viewApply, viewPending, viewRejected, viewForgot, viewResetPassword].forEach((node) => {
            if (node) node.style.display = 'none';
        });

        if (state === 'approved' && profile) {
            // 설명: 승인된 회원만 포털 잠금 해제
            if (overlay) overlay.style.display = 'none';
            document.body.classList.remove('auth-locked');
            currentProfile = profile;
            updateSidebarUserUI(profile);

            if (adminBtn) {
                if (profile.role === 'admin') {
                    adminBtn.style.display = 'flex';
                    refreshPendingBadgeCount();
                } else {
                    adminBtn.style.display = 'none';
                }
            }
            return;
        }

        // 설명: 미승인 또는 미로그인 상태에서는 포털을 잠그고 인증 오버레이 표시
        document.body.classList.add('auth-locked');
        if (overlay) overlay.style.display = 'flex';
        if (adminBtn) adminBtn.style.display = 'none';

        if (state === 'loading') {
            if (viewLoading) viewLoading.style.display = 'flex';
            const loadingMsg = el('auth-loading-message');
            if (loadingMsg && customMessage) {
                loadingMsg.textContent = customMessage;
            }
        } else if (state === 'auth') {
            if (viewForms) viewForms.style.display = 'block';
            if (customMessage) {
                showAuthAlert('error', customMessage);
            }
        } else if (state === 'apply') {
            if (viewApply) viewApply.style.display = 'block';
            const emailEl = el('apply-user-email');
            if (emailEl && currentUser) {
                emailEl.textContent = currentUser.email || '-';
            }
            const nameInput = el('apply-full-name');
            if (nameInput && currentUser && currentUser.user_metadata && currentUser.user_metadata.full_name) {
                if (!nameInput.value) {
                    nameInput.value = currentUser.user_metadata.full_name;
                }
            }
        } else if (state === 'pending') {
            if (viewPending) viewPending.style.display = 'block';
            if (profile) {
                if (el('pending-user-name')) el('pending-user-name').textContent = profile.full_name || '-';
                if (el('pending-user-dept')) el('pending-user-dept').textContent = profile.department || '미입력';
                if (el('pending-user-email')) el('pending-user-email').textContent = profile.email || '-';
            }
        } else if (state === 'rejected') {
            if (viewRejected) viewRejected.style.display = 'block';
            if (profile && el('rejected-user-email')) {
                el('rejected-user-email').textContent = profile.email || '-';
            }
        } else if (state === 'forgot') {
            if (viewForgot) viewForgot.style.display = 'block';
            const loginEmail = (el('login-email')?.value || '').trim();
            const forgotEmail = el('forgot-email');
            if (forgotEmail && loginEmail && !forgotEmail.value) {
                forgotEmail.value = loginEmail;
            }
        } else if (state === 'reset-password') {
            if (viewResetPassword) viewResetPassword.style.display = 'block';
        }
    }

    // 설명: 좌측 사이드바 하단 사용자 프로필 정보 업데이트
    function updateSidebarUserUI(profile) {
        const userBox = el('sidebar-user-box');
        const nameEl = el('sidebar-user-name');
        const deptEl = el('sidebar-user-dept');
        const roleBadge = el('sidebar-user-role');

        if (!userBox || !profile) return;

        userBox.style.display = 'flex';
        if (nameEl) nameEl.textContent = profile.full_name || profile.email;
        if (deptEl) deptEl.textContent = profile.department ? `${profile.department}` : profile.email;

        if (roleBadge) {
            if (profile.role === 'admin') {
                roleBadge.textContent = '관리자';
                roleBadge.className = 'user-role-badge admin';
            } else {
                roleBadge.textContent = '일반회원';
                roleBadge.className = 'user-role-badge member';
            }
        }
    }

    // 설명: 로그인 탭 / 회원가입 탭 전환
    function switchAuthTab(tabName) {
        const loginTabBtn = el('tab-btn-login');
        const signupTabBtn = el('tab-btn-signup');
        const loginForm = el('portal-login-form');
        const signupForm = el('portal-signup-form');

        showAuthAlert('', '');

        if (tabName === 'signup') {
            if (loginTabBtn) loginTabBtn.classList.remove('active');
            if (signupTabBtn) signupTabBtn.classList.add('active');
            if (loginForm) loginForm.style.display = 'none';
            if (signupForm) signupForm.style.display = 'flex';
        } else {
            if (signupTabBtn) signupTabBtn.classList.remove('active');
            if (loginTabBtn) loginTabBtn.classList.add('active');
            if (signupForm) signupForm.style.display = 'none';
            if (loginForm) loginForm.style.display = 'flex';
        }
    }

    // 설명: 현재 인증된 사용자의 portal_members 프로필 조회
    async function fetchPortalProfile(userId) {
        const { data, error } = await supabaseClient
            .from('portal_members')
            .select('id, email, full_name, department, role, status, approved_at, created_at')
            .eq('id', userId)
            .maybeSingle();

        if (error) {
            throw error;
        }
        return data;
    }

    // 설명: 서버 검증(getUser) 후 포털 회원 상태 동기화
    async function syncCurrentSessionState() {
        if (!supabaseClient || isHandlingAuthEvent) return;
        isHandlingAuthEvent = true;

        try {
            // 설명: 비밀번호 복구 링크로 진입한 경우 포털 잠금을 해제하지 않고 새 비밀번호 입력 화면을 유지
            if (isRecoveryMode) {
                renderAuthState('reset-password');
                return;
            }

            const { data: userData, error: userError } = await supabaseClient.auth.getUser();

            if (userError || !userData || !userData.user) {
                currentUser = null;
                currentProfile = null;
                renderAuthState('auth');
                return;
            }

            currentUser = userData.user;
            let profile = await fetchPortalProfile(currentUser.id);

            // 설명: 방금 회원가입한 직후 트리거 반영이 지연되었거나 기존 계정인 경우 분기
            if (!profile) {
                const meta = currentUser.user_metadata || {};
                if (meta.portal_signup === true || meta.portal_signup === 'true') {
                    // 설명: 메타데이터에 포털 가입 표시가 있으면 1회 보완 등록 시도
                    const fallbackName = (meta.full_name || '').trim() || (currentUser.email || '').split('@')[0];
                    const fallbackDept = (meta.department || '').trim();
                    const { error: insertErr } = await supabaseClient
                        .from('portal_members')
                        .insert({
                            id: currentUser.id,
                            email: currentUser.email,
                            full_name: fallbackName,
                            department: fallbackDept,
                            role: 'member',
                            status: 'pending'
                        });

                    if (!insertErr) {
                        profile = await fetchPortalProfile(currentUser.id);
                    }
                }
            }

            if (!profile) {
                // 설명: 기존 주간회의 시스템 계정이지만 포털 회원으로 아직 신청하지 않은 경우
                renderAuthState('apply');
                return;
            }

            currentProfile = profile;
            if (profile.status === 'approved') {
                renderAuthState('approved', profile);
            } else if (profile.status === 'rejected') {
                renderAuthState('rejected', profile);
            } else {
                renderAuthState('pending', profile);
            }
        } catch (err) {
            console.error('세션 확인 오류:', err);
            renderAuthState('auth', null, translateAuthError(err));
        } finally {
            isHandlingAuthEvent = false;
        }
    }

    // 설명: 로그인 폼 제출 처리
    async function handleLoginSubmit(event) {
        event.preventDefault();
        if (!supabaseClient) return;

        const email = (el('login-email')?.value || '').trim();
        const password = el('login-password')?.value || '';
        const submitBtn = el('login-submit-btn');

        showAuthAlert('', '');

        if (!email || !password) {
            showAuthAlert('error', '이메일과 비밀번호를 모두 입력해 주세요.');
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = '로그인 확인 중...';
        }

        try {
            const { error } = await supabaseClient.auth.signInWithPassword({
                email,
                password
            });

            if (error) {
                showAuthAlert('error', translateAuthError(error));
                return;
            }

            await syncCurrentSessionState();
        } catch (err) {
            showAuthAlert('error', translateAuthError(err));
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = '포털 로그인';
            }
        }
    }

    // 설명: 회원가입 폼 제출 처리 및 입력값 유효성 검증
    async function handleSignupSubmit(event) {
        event.preventDefault();
        if (!supabaseClient) return;

        const email = (el('signup-email')?.value || '').trim();
        const password = el('signup-password')?.value || '';
        const passwordConfirm = el('signup-password-confirm')?.value || '';
        const fullName = (el('signup-full-name')?.value || '').trim();
        const department = (el('signup-department')?.value || '').trim();
        const submitBtn = el('signup-submit-btn');

        showAuthAlert('', '');

        // 설명: 이메일 형식 검증
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            showAuthAlert('error', '올바른 이메일 주소를 입력해 주세요.');
            return;
        }

        // 설명: 비밀번호 정책 검증 (8자 이상, 영문 및 숫자 포함)
        if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
            showAuthAlert('error', '비밀번호는 8자 이상이며 영문과 숫자를 모두 포함해야 합니다.');
            return;
        }

        if (password !== passwordConfirm) {
            showAuthAlert('error', '비밀번호 확인이 일치하지 않습니다.');
            return;
        }

        if (fullName.length < 2) {
            showAuthAlert('error', '이름은 2자 이상 입력해 주세요.');
            return;
        }

        if (!department) {
            showAuthAlert('error', '소속(부서/팀)을 입력해 주세요.');
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = '가입 신청 중...';
        }

        try {
            const { data, error } = await supabaseClient.auth.signUp({
                email,
                password,
                options: {
                    data: {
                        full_name: fullName,
                        department: department,
                        portal_signup: true
                    }
                }
            });

            if (error) {
                showAuthAlert('error', translateAuthError(error));
                return;
            }

            // 설명: Supabase에서 이미 가입된 이메일일 때 identities 배열이 비어 반환되는 경우 처리
            if (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
                showAuthAlert('error', '이미 등록된 이메일입니다. 로그인 탭에서 기존 계정으로 로그인해 주세요.');
                return;
            }

            // 설명: 가입 폼 초기화
            const signupForm = el('portal-signup-form');
            if (signupForm) signupForm.reset();

            if (data && data.session) {
                // 설명: 이메일 인증이 비활성화되어 즉시 세션이 발급된 경우 -> 승인 대기 화면으로 이동
                await syncCurrentSessionState();
            } else {
                // 설명: 이메일 인증이 필요한 경우 -> 인증 안내 후 로그인 탭으로 전환
                switchAuthTab('login');
                showAuthAlert(
                    'success',
                    '회원가입 신청이 접수되었습니다. 발송된 이메일의 인증 링크를 확인하신 뒤 로그인해 주세요. (관리자 승인 완료 후 이용 가능)'
                );
            }
        } catch (err) {
            showAuthAlert('error', translateAuthError(err));
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = '회원가입 신청';
            }
        }
    }

    // 설명: 기존 Supabase 계정 사용자가 포털 이용을 처음 신청할 때의 처리
    async function handlePortalApplySubmit(event) {
        event.preventDefault();
        if (!supabaseClient || !currentUser) return;

        const fullName = (el('apply-full-name')?.value || '').trim();
        const department = (el('apply-department')?.value || '').trim();
        const submitBtn = el('apply-submit-btn');

        showApplyAlert('', '');

        if (fullName.length < 2) {
            showApplyAlert('error', '이름은 2자 이상 입력해 주세요.');
            return;
        }
        if (!department) {
            showApplyAlert('error', '소속(부서/팀)을 입력해 주세요.');
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = '이용 신청 중...';
        }

        try {
            const { error } = await supabaseClient
                .from('portal_members')
                .insert({
                    id: currentUser.id,
                    email: currentUser.email,
                    full_name: fullName,
                    department: department,
                    role: 'member',
                    status: 'pending'
                });

            if (error) {
                showApplyAlert('error', translateAuthError(error));
                return;
            }

            await syncCurrentSessionState();
        } catch (err) {
            showApplyAlert('error', translateAuthError(err));
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = '포털 이용 승인 요청';
            }
        }
    }

    // 설명: 로그아웃 처리 및 작업 중인 iframe 초기화
    async function handleLogout() {
        if (!supabaseClient) return;

        try {
            await supabaseClient.auth.signOut();
        } catch (err) {
            console.error('로그아웃 오류:', err);
        }

        // 설명: 보안을 위해 열린 계산기 iframe 및 홈 탭 상태를 초기화
        const iframe = el('active-iframe');
        if (iframe) iframe.src = 'about:blank';

        const homeNav = document.querySelector('.nav-item[onclick*="home"]');
        if (typeof window.switchTab === 'function' && homeNav) {
            window.switchTab('home', homeNav);
        }

        const userBox = el('sidebar-user-box');
        if (userBox) userBox.style.display = 'none';

        closeAdminModal();
        currentUser = null;
        currentProfile = null;
        switchAuthTab('login');
        renderAuthState('auth');
    }

    // 설명: 비밀번호 재설정 메일 발송 요청 처리
    async function handleForgotSubmit(event) {
        event.preventDefault();
        if (!supabaseClient) return;

        const email = (el('forgot-email')?.value || '').trim();
        const submitBtn = el('forgot-submit-btn');

        showForgotAlert('', '');

        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            showForgotAlert('error', '올바른 이메일 주소를 입력해 주세요.');
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = '메일 발송 중...';
        }

        try {
            // 설명: 웹(http/https)에서 실행 중이면 현재 페이지 URL로, 로컬(file://)이면 배포된 GitHub Pages URL로 복귀
            const redirectTo = window.location.protocol.startsWith('http')
                ? (window.location.origin + window.location.pathname)
                : DEFAULT_PORTAL_REDIRECT_URL;

            const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
                redirectTo
            });

            if (error) {
                showForgotAlert('error', translateAuthError(error));
                return;
            }

            showForgotAlert(
                'success',
                '비밀번호 재설정 메일을 발송했습니다. 이메일 수신함(스팸함 포함)에서 링크를 클릭해 새 비밀번호를 설정해 주세요.'
            );
        } catch (err) {
            showForgotAlert('error', translateAuthError(err));
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = '재설정 메일 보내기';
            }
        }
    }

    // 설명: 비밀번호 복구 링크 접속 후 새 비밀번호 저장 처리
    async function handleResetPasswordSubmit(event) {
        event.preventDefault();
        if (!supabaseClient) return;

        const newPassword = el('reset-new-password')?.value || '';
        const confirmPassword = el('reset-confirm-password')?.value || '';
        const submitBtn = el('reset-submit-btn');

        showResetAlert('', '');

        if (newPassword.length < 8 || !/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
            showResetAlert('error', '비밀번호는 8자 이상이며 영문과 숫자를 모두 포함해야 합니다.');
            return;
        }

        if (newPassword !== confirmPassword) {
            showResetAlert('error', '새 비밀번호 확인이 일치하지 않습니다.');
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = '저장 중...';
        }

        try {
            const { error } = await supabaseClient.auth.updateUser({
                password: newPassword
            });

            if (error) {
                showResetAlert('error', translateAuthError(error));
                return;
            }

            isRecoveryMode = false;

            // 설명: 주소창에 남아있는 복구 토큰(해시/쿼리) 정리
            if (window.history && typeof window.history.replaceState === 'function') {
                window.history.replaceState(null, '', window.location.pathname);
            }

            const resetForm = el('portal-reset-form');
            if (resetForm) resetForm.reset();

            // 설명: 새 비밀번호로 다시 깔끔하게 로그인할 수 있도록 세션 정리 후 로그인 화면으로 안내
            try {
                await supabaseClient.auth.signOut();
            } catch (signOutErr) {
                console.error('재설정 후 로그아웃 정리 오류:', signOutErr);
            }

            switchAuthTab('login');
            renderAuthState('auth');
            showAuthAlert('success', '새 비밀번호가 저장되었습니다. 새 비밀번호로 로그인해 주세요.');
        } catch (err) {
            showResetAlert('error', translateAuthError(err));
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = '새 비밀번호 저장';
            }
        }
    }

    // 설명: 상단 관리자 버튼의 승인 대기 건수 배지 갱신
    async function refreshPendingBadgeCount() {
        if (!supabaseClient || !currentProfile || currentProfile.role !== 'admin') return;

        try {
            const { count, error } = await supabaseClient
                .from('portal_members')
                .select('id', { count: 'exact', head: true })
                .eq('status', 'pending');

            if (error) return;

            const badge = el('pending-count-badge');
            if (!badge) return;

            if (count && count > 0) {
                badge.textContent = String(count);
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        } catch (err) {
            console.error('대기 건수 조회 오류:', err);
        }
    }

    // 설명: 관리자용 [회원 승인 관리] 모달 열기
    async function openAdminModal() {
        if (!currentProfile || currentProfile.role !== 'admin') return;
        const modal = el('admin-members-modal');
        if (!modal) return;
        modal.style.display = 'flex';
        await loadAdminMembers();
    }

    // 설명: 관리자용 [회원 승인 관리] 모달 닫기
    function closeAdminModal() {
        const modal = el('admin-members-modal');
        if (modal) modal.style.display = 'none';
    }

    // 설명: 관리자 모달 상태 필터 변경
    function setAdminFilter(filterStatus) {
        currentAdminFilter = filterStatus;
        document.querySelectorAll('.admin-filter-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.filter === filterStatus);
        });
        renderAdminMembersTable();
    }

    // 설명: 전체 포털 회원 목록 조회 (관리자 전용)
    async function loadAdminMembers() {
        const tbody = el('admin-members-tbody');
        const msgBox = el('admin-modal-alert');
        if (msgBox) msgBox.style.display = 'none';
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 28px; color: var(--text-muted);">회원 목록을 불러오는 중입니다...</td></tr>';
        }

        try {
            const { data, error } = await supabaseClient
                .from('portal_members')
                .select('id, email, full_name, department, role, status, approved_at, created_at')
                .order('created_at', { ascending: false });

            if (error) throw error;

            cachedAdminMembers = data || [];
            renderAdminMembersTable();
            await refreshPendingBadgeCount();
        } catch (err) {
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 28px; color: #fca5a5;">회원 목록 조회 실패: ${escapeHtml(translateAuthError(err))}</td></tr>`;
            }
        }
    }

    // 설명: 필터링된 회원 목록을 테이블에 렌더링
    function renderAdminMembersTable() {
        const tbody = el('admin-members-tbody');
        if (!tbody) return;

        const filtered = cachedAdminMembers.filter((m) => {
            if (currentAdminFilter === 'all') return true;
            return m.status === currentAdminFilter;
        });

        // 설명: 요약 카운트 업데이트
        const pendingCnt = cachedAdminMembers.filter((m) => m.status === 'pending').length;
        const approvedCnt = cachedAdminMembers.filter((m) => m.status === 'approved').length;
        const rejectedCnt = cachedAdminMembers.filter((m) => m.status === 'rejected').length;

        if (el('admin-count-all')) el('admin-count-all').textContent = String(cachedAdminMembers.length);
        if (el('admin-count-pending')) el('admin-count-pending').textContent = String(pendingCnt);
        if (el('admin-count-approved')) el('admin-count-approved').textContent = String(approvedCnt);
        if (el('admin-count-rejected')) el('admin-count-rejected').textContent = String(rejectedCnt);

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 32px; color: var(--text-muted);">해당 조건의 회원이 없습니다.</td></tr>';
            return;
        }

        tbody.innerHTML = filtered.map((member) => {
            const isSelf = currentUser && member.id === currentUser.id;
            const statusMap = {
                pending: { label: '승인 대기', cls: 'status-pending' },
                approved: { label: '승인 완료', cls: 'status-approved' },
                rejected: { label: '거절됨', cls: 'status-rejected' }
            };
            const st = statusMap[member.status] || statusMap.pending;
            const roleLabel = member.role === 'admin' ? '관리자' : '일반회원';
            const roleCls = member.role === 'admin' ? 'admin' : 'member';

            return `
                <tr data-member-id="${escapeHtml(member.id)}">
                    <td>
                        <div class="admin-member-name">${escapeHtml(member.full_name)} ${isSelf ? '<span class="self-tag">나</span>' : ''}</div>
                        <div class="admin-member-email">${escapeHtml(member.email)}</div>
                    </td>
                    <td>${escapeHtml(member.department || '-')}</td>
                    <td><span class="user-role-badge ${roleCls}">${roleLabel}</span></td>
                    <td><span class="member-status-badge ${st.cls}">${st.label}</span></td>
                    <td style="font-size: 0.78rem; color: var(--text-muted);">${formatDateTime(member.created_at)}</td>
                    <td>
                        <div class="admin-action-group">
                            ${member.status !== 'approved' ? `<button type="button" class="admin-act-btn approve" data-action="approve" data-id="${escapeHtml(member.id)}">승인</button>` : ''}
                            ${member.status !== 'rejected' && !isSelf ? `<button type="button" class="admin-act-btn reject" data-action="reject" data-id="${escapeHtml(member.id)}">거절</button>` : ''}
                            ${!isSelf ? `<button type="button" class="admin-act-btn role" data-action="toggle-role" data-id="${escapeHtml(member.id)}" data-role="${escapeHtml(member.role)}">${member.role === 'admin' ? '회원전환' : '관리자지정'}</button>` : ''}
                            ${!isSelf ? `<button type="button" class="admin-act-btn delete" data-action="delete" data-id="${escapeHtml(member.id)}" data-name="${escapeHtml(member.full_name)}">삭제</button>` : ''}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    // 설명: 회원 승인/거절 상태 변경 (관리자 전용)
    async function updateMemberStatus(memberId, newStatus) {
        if (!currentProfile || currentProfile.role !== 'admin') return;

        const payload = {
            status: newStatus,
            approved_by: newStatus === 'approved' && currentUser ? currentUser.id : null,
            approved_at: newStatus === 'approved' ? new Date().toISOString() : null
        };

        const { error } = await supabaseClient
            .from('portal_members')
            .update(payload)
            .eq('id', memberId);

        if (error) {
            alert(`상태 변경 실패: ${translateAuthError(error)}`);
            return;
        }

        await loadAdminMembers();
    }

    // 설명: 회원 권한(관리자 ↔ 일반회원) 전환 (관리자 전용)
    async function toggleMemberRole(memberId, currentRole) {
        if (!currentProfile || currentProfile.role !== 'admin') return;
        if (currentUser && memberId === currentUser.id) return;

        const nextRole = currentRole === 'admin' ? 'member' : 'admin';
        const confirmMsg = nextRole === 'admin'
            ? '이 회원에게 포털 관리자 권한을 부여하시겠습니까?'
            : '이 회원의 관리자 권한을 해제하고 일반회원으로 전환하시겠습니까?';

        if (!confirm(confirmMsg)) return;

        const { error } = await supabaseClient
            .from('portal_members')
            .update({ role: nextRole })
            .eq('id', memberId);

        if (error) {
            alert(`권한 변경 실패: ${translateAuthError(error)}`);
            return;
        }

        await loadAdminMembers();
    }

    // 설명: 포털 회원 목록에서 회원 삭제 (관리자 전용)
    async function deleteMember(memberId, memberName) {
        if (!currentProfile || currentProfile.role !== 'admin') return;
        if (currentUser && memberId === currentUser.id) return;

        if (!confirm(`'${memberName}' 회원을 포털 접근 목록에서 삭제하시겠습니까?`)) return;

        const { error } = await supabaseClient
            .from('portal_members')
            .delete()
            .eq('id', memberId);

        if (error) {
            alert(`회원 삭제 실패: ${translateAuthError(error)}`);
            return;
        }

        await loadAdminMembers();
    }

    // 설명: UI 이벤트 리스너 일괄 연결
    function bindEvents() {
        const loginTabBtn = el('tab-btn-login');
        const signupTabBtn = el('tab-btn-signup');
        const loginForm = el('portal-login-form');
        const signupForm = el('portal-signup-form');
        const applyForm = el('portal-apply-form');
        const recheckBtn = el('pending-recheck-btn');
        const pendingLogoutBtn = el('pending-logout-btn');
        const rejectedLogoutBtn = el('rejected-logout-btn');
        const applyLogoutBtn = el('apply-logout-btn');
        const sidebarLogoutBtn = el('sidebar-logout-btn');
        const adminPanelBtn = el('admin-panel-btn');
        const adminCloseBtn = el('admin-modal-close-btn');
        const adminRefreshBtn = el('admin-refresh-btn');
        const adminModal = el('admin-members-modal');
        const adminTbody = el('admin-members-tbody');
        const forgotBtn = el('forgot-password-btn');
        const forgotForm = el('portal-forgot-form');
        const forgotBackBtn = el('forgot-back-btn');
        const resetForm = el('portal-reset-form');
        const resetCancelBtn = el('reset-cancel-btn');

        if (loginTabBtn) loginTabBtn.addEventListener('click', () => switchAuthTab('login'));
        if (signupTabBtn) signupTabBtn.addEventListener('click', () => switchAuthTab('signup'));
        if (loginForm) loginForm.addEventListener('submit', handleLoginSubmit);
        if (signupForm) signupForm.addEventListener('submit', handleSignupSubmit);
        if (applyForm) applyForm.addEventListener('submit', handlePortalApplySubmit);

        if (forgotBtn) {
            forgotBtn.addEventListener('click', () => {
                showForgotAlert('', '');
                renderAuthState('forgot');
            });
        }
        if (forgotBackBtn) {
            forgotBackBtn.addEventListener('click', () => {
                switchAuthTab('login');
                renderAuthState('auth');
            });
        }
        if (forgotForm) forgotForm.addEventListener('submit', handleForgotSubmit);
        if (resetForm) resetForm.addEventListener('submit', handleResetPasswordSubmit);
        if (resetCancelBtn) {
            resetCancelBtn.addEventListener('click', () => {
                isRecoveryMode = false;
                if (window.history && typeof window.history.replaceState === 'function') {
                    window.history.replaceState(null, '', window.location.pathname);
                }
                handleLogout();
            });
        }

        if (recheckBtn) recheckBtn.addEventListener('click', syncCurrentSessionState);
        if (pendingLogoutBtn) pendingLogoutBtn.addEventListener('click', handleLogout);
        if (rejectedLogoutBtn) rejectedLogoutBtn.addEventListener('click', handleLogout);
        if (applyLogoutBtn) applyLogoutBtn.addEventListener('click', handleLogout);
        if (sidebarLogoutBtn) sidebarLogoutBtn.addEventListener('click', handleLogout);

        if (adminPanelBtn) adminPanelBtn.addEventListener('click', openAdminModal);
        if (adminCloseBtn) adminCloseBtn.addEventListener('click', closeAdminModal);
        if (adminRefreshBtn) adminRefreshBtn.addEventListener('click', loadAdminMembers);

        // 설명: 모달 바깥 배경 클릭 시 닫기
        if (adminModal) {
            adminModal.addEventListener('click', (e) => {
                if (e.target === adminModal) closeAdminModal();
            });
        }

        // 설명: 필터 버튼 클릭 이벤트 위임
        document.querySelectorAll('.admin-filter-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                setAdminFilter(btn.dataset.filter || 'all');
            });
        });

        // 설명: 테이블 내 승인/거절/권한변경/삭제 버튼 이벤트 위임
        if (adminTbody) {
            adminTbody.addEventListener('click', (e) => {
                const target = e.target.closest('button[data-action]');
                if (!target) return;

                const action = target.dataset.action;
                const memberId = target.dataset.id;
                if (!memberId) return;

                if (action === 'approve') {
                    updateMemberStatus(memberId, 'approved');
                } else if (action === 'reject') {
                    updateMemberStatus(memberId, 'rejected');
                } else if (action === 'toggle-role') {
                    toggleMemberRole(memberId, target.dataset.role || 'member');
                } else if (action === 'delete') {
                    deleteMember(memberId, target.dataset.name || '');
                }
            });
        }
    }

    // 설명: 포털 인증 모듈 초기화 진입점
    async function initPortalAuth() {
        bindEvents();
        renderAuthState('loading', null, '보안 인증 상태를 확인하고 있습니다...');

        // 설명: 오프라인 상태 등으로 Supabase SDK가 로드되지 않은 경우 안내
        if (!window.supabase || typeof window.supabase.createClient !== 'function') {
            renderAuthState(
                'auth',
                null,
                '인증 서버 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 페이지를 새로고침해 주세요.'
            );
            return;
        }

        try {
            if (hasRecoveryTokenInUrl()) {
                isRecoveryMode = true;
            }

            supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

            // 설명: 인증 상태 변경 이벤트 구독 (로그인/로그아웃/토큰 갱신/비밀번호 복구 감지)
            supabaseClient.auth.onAuthStateChange((event) => {
                if (event === 'PASSWORD_RECOVERY') {
                    isRecoveryMode = true;
                    showResetAlert('', '');
                    renderAuthState('reset-password');
                    return;
                }
                if (event === 'SIGNED_OUT') {
                    isRecoveryMode = false;
                    currentUser = null;
                    currentProfile = null;
                    renderAuthState('auth');
                } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
                    syncCurrentSessionState();
                }
            });

            await syncCurrentSessionState();
        } catch (err) {
            console.error('인증 초기화 실패:', err);
            renderAuthState('auth', null, '인증 시스템 초기화에 실패했습니다. 잠시 후 다시 시도해 주세요.');
        }
    }

    // 설명: 외부에서 필요 시 참조할 수 있도록 전역 객체 등록
    window.PortalAuth = {
        init: initPortalAuth,
        logout: handleLogout,
        openAdminModal,
        closeAdminModal,
        refresh: syncCurrentSessionState
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initPortalAuth);
    } else {
        initPortalAuth();
    }
})();
