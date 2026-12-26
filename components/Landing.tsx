'use client';
import { useState } from 'react';
import { api } from './api';
import { ProfileFields, toPayload, type Profile } from './ProfileFields';

const START: Profile = { name: '', city: 'Bengaluru', locality: 'MG Road', address_line: '', diet: 'veg', allergens: [], budget: '' };
type Mode = 'try' | 'signup' | 'login';

export function Landing() {
  const [mode, setMode] = useState<Mode>('try');
  const [profile, setProfile] = useState(START);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (mode === 'try') await api('/api/auth/demo', { body: { ...toPayload(profile), name: 'Guest' } });
      if (mode === 'signup') await api('/api/auth/signup', { body: { ...toPayload(profile), email, password } });
      if (mode === 'login') await api('/api/auth/login', { body: { email, password } });
      location.reload();
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }
  const switchTo = (m: Mode) => { setMode(m); setError(''); };

  return (
    <main className="landing">
      <section className="pitch">
        <p className="brand">Twiggy Genie</p>
        <h1>Say what you feel like eating.</h1>
        <p className="lede">Genie finds it, fills your cart, and waits for your yes. It will not add a dish that breaks your diet or allergies, whatever you or a restaurant tells it.</p>
        <ul className="sayings">
          <li>Something spicy under ₹300, in 30 minutes, no peanuts</li>
          <li>Make it two</li>
          <li>Bhai kuch meetha mangwa do, 150 ke andar</li>
        </ul>
      </section>
      <form className="bill bill-form" onSubmit={submit}>
        <h2>{mode === 'try' ? 'Tell Genie the rules' : mode === 'signup' ? 'Create your account' : 'Log in'}</h2>
        {mode !== 'login' && <ProfileFields value={profile} onChange={setProfile} full={mode === 'signup'} />}
        {mode !== 'try' && (
          <>
            <label className="field"><span>Email</span><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
            <label className="field"><span>Password{mode === 'signup' ? ' (8 characters or more)' : ''}</span><input type="password" required minLength={mode === 'signup' ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></label>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{mode === 'try' ? 'Start ordering' : mode === 'signup' ? 'Create account' : 'Log in'}</button>
        <p className="switch">
          {mode !== 'try' && <button type="button" onClick={() => switchTo('try')}>Try without an account</button>}
          {mode !== 'signup' && <button type="button" onClick={() => switchTo('signup')}>Create an account</button>}
          {mode !== 'login' && <button type="button" onClick={() => switchTo('login')}>Log in</button>}
        </p>
        <p className="fine">Demo app. No real restaurants, payments or deliveries.</p>
      </form>
    </main>
  );
}
