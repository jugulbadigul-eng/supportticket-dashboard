/* ===========================
   AUTHENTICATION via `supportticket` table
   (username/email + password stored in DB)
=========================== */
document.addEventListener('DOMContentLoaded', () => {

  /* ── LOGIN FORM ── */
  const loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      const userInput = (
        document.getElementById('email') ||
        document.getElementById('username')
      ).value.trim().toLowerCase();
      const password = document.getElementById('password').value;
      const errorMsg = document.getElementById('errorMsg');
      const loginBtn = document.getElementById('loginBtn');

      errorMsg.style.display = 'none';
      loginBtn.disabled = true;
      loginBtn.textContent = 'Signing in…';

      // Look up user in supportticket table
      const { data, error } = await _supabase
        .from('supportticket')
        .select('*')
        .or(`username.ilike.${userInput},email.ilike.${userInput}`)
        .eq('password', password)
        .maybeSingle();

      if (error || !data) {
        errorMsg.textContent = 'Invalid username or password.';
        errorMsg.style.display = 'block';
        loginBtn.disabled = false;
        loginBtn.textContent = 'SIGN IN';
        return;
      }

      // Store session in localStorage
      localStorage.setItem('currentUser', JSON.stringify({
        id:       data.id,
        username: data.username,
        email:    data.email || ''
      }));

      window.location.href = 'index.html';
    });
  }

  /* ── SIGNUP FORM ── */
  const signupForm = document.getElementById('signupForm');
  if (signupForm) {
    signupForm.addEventListener('submit', async (e) => {
      e.preventDefault();

      const username        = document.getElementById('username')?.value.trim() || '';
      const email           = document.getElementById('email')?.value.trim().toLowerCase() || '';
      const password        = document.getElementById('password').value;
      const confirmPassword = document.getElementById('confirmPassword')?.value || password;
      const errorMsg        = document.getElementById('errorMsg');
      const successMsg      = document.getElementById('successMsg');
      const signupBtn       = document.getElementById('signupBtn');

      errorMsg.style.display = 'none';
      if (successMsg) successMsg.style.display = 'none';

      if (password !== confirmPassword) {
        errorMsg.textContent = 'Passwords do not match.';
        errorMsg.style.display = 'block';
        return;
      }

      signupBtn.disabled = true;
      signupBtn.textContent = 'Creating account…';

      // Check if username or email already exists
      const { data: existing } = await _supabase
        .from('supportticket')
        .select('id')
        .is('ticket_id', null)
        .or(`username.ilike.${username},email.ilike.${email}`)
        .maybeSingle();

      if (existing) {
        errorMsg.textContent = 'Username or email already registered.';
        errorMsg.style.display = 'block';
        signupBtn.disabled = false;
        signupBtn.textContent = 'SIGN UP';
        return;
      }

      // Insert new user into supportticket
      const { error } = await _supabase
        .from('supportticket')
        .insert({ username, email: email || null, password });

      if (error) {
        errorMsg.textContent = error.message || 'Signup failed. Please try again.';
        errorMsg.style.display = 'block';
        signupBtn.disabled = false;
        signupBtn.textContent = 'SIGN UP';
        return;
      }

      // Success — update button immediately
      signupBtn.textContent = '✓ Account Created';

      if (successMsg) {
        successMsg.textContent = 'Account created! Redirecting to sign in…';
        successMsg.style.display = 'block';
      }

      setTimeout(() => { window.location.href = 'login.html'; }, 1000);
    });
  }

  /* ── Already logged-in guard ── */
  const user = localStorage.getItem('currentUser');
  if (user && (loginForm || signupForm)) {
    window.location.href = 'index.html';
  }
});
