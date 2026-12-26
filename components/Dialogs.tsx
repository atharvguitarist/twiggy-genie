'use client';
import { useEffect, useRef, useState } from 'react';
import type { User } from '@/lib/auth';
import { api } from './api';
import { ProfileFields, toPayload, type Profile } from './ProfileFields';

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onClose={onClose} aria-label={title}><header><h2>{title}</h2><button className="plain" onClick={() => ref.current?.close()}>Close</button></header>{children}</dialog>;
}

export function ProfileDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const [p, setP] = useState<Profile>({ name: user.name, city: user.city, locality: user.locality, address_line: user.address_line, diet: user.diet, allergens: user.allergens, budget: user.default_budget ? String(user.default_budget) : '' });
  const [error, setError] = useState('');
  return (
    <Modal title="Your profile" onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); try { await api('/api/me', { method: 'PATCH', body: toPayload(p) }); location.reload(); } catch (err) { setError((err as Error).message); } }}>
        <ProfileFields value={p} onChange={setP} full />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Save profile</button>
        <button type="button" className="plain" onClick={async () => { await api('/api/auth/logout', { method: 'POST' }); location.reload(); }}>Log out</button>
      </form>
    </Modal>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState('');
  const [note, setNote] = useState('');
  const url = `${location.origin}/mcp`;
  const config = JSON.stringify({ mcpServers: { twiggy: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${TWIGGY_AUTH}'], env: { TWIGGY_AUTH: `Bearer ${token || '<your token>'}` } } } }, null, 2);
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setNote('Copied.'); } catch { setNote('Select the text and copy it.'); } };
  return (
    <Modal title="Use Twiggy in another assistant" onClose={onClose}>
      <p>Any assistant that supports MCP can order for you, with the same diet, allergy and confirmation rules.</p>
      <p>Server address: <code>{url}</code></p>
      {token ? <p>Your token, shown once: <code className="token">{token}</code></p>
        : <button className="primary" onClick={async () => { try { setToken((await api('/api/me/token', { method: 'POST' })).token); } catch (e) { setNote((e as Error).message); } }}>Create a token</button>}
      <p>For Claude Desktop, add this to its config file and restart it. In MCP Inspector or Cursor, use the address with an Authorization header.</p>
      <pre tabIndex={0}>{config}</pre>
      <button className="plain" onClick={() => copy(config)}>Copy config</button> <span role="status">{note}</span>
    </Modal>
  );
}
