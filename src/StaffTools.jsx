import { useEffect, useState } from 'react';
import { staffApi } from './staffApi';
import './DesignationMaster.css';

const emptyEntry = { title: '', body: '' };

export default function StaffTools({ kind, role }) {
  const [entries, setEntries] = useState([]);
  const [draft, setDraft] = useState(emptyEntry);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const path = `workspace-tools/${kind}`;

  useEffect(() => {
    const controller = new AbortController();
    staffApi(path, { signal: controller.signal })
      .then(setEntries)
      .catch((error) => {
        if (!controller.signal.aborted) setNotice({ error: true, text: error.message });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, version]);

  async function saveEntry(event) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await staffApi(draft.id ? `${path}/${draft.id}` : path, {
        method: draft.id ? 'PUT' : 'POST',
        body: { title: draft.title, body: draft.body },
      });
      setDraft(emptyEntry);
      setNotice({ text: kind === 'notes' ? 'Note saved.' : 'Message published.' });
      setVersion((current) => current + 1);
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function removeEntry(entry) {
    if (!window.confirm(`Delete “${entry.title}”?`)) return;
    setBusy(true);
    setNotice(null);
    try {
      await staffApi(`${path}/${entry.id}`, { method: 'DELETE' });
      if (draft.id === entry.id) setDraft(emptyEntry);
      setNotice({ text: 'Entry deleted.' });
      setVersion((current) => current + 1);
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="manage-section">
      <section className="card-surface">
        <form className="designation-form" onSubmit={saveEntry}>
          {kind !== 'notes' && <p>{role === 'Admin' ? 'Visible to all staff.' : 'Visible to administrators and staff in your branch or service center.'}</p>}
          <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <div className="form-grid">
              <label className="field-group"><span>Title</span>
                <input required maxLength={150} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
              </label>
              <label className="field-group"><span>{kind === 'notes' ? 'Note' : 'Message'}</span>
                <textarea required rows={4} maxLength={4000} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
              </label>
            </div>
            <div className="action-row">
              <button className="primary-button" type="submit">{draft.id || kind === 'notes' ? 'Save' : 'Publish'}</button>
              {draft.id && <button className="tab-button" type="button" onClick={() => setDraft(emptyEntry)}>Cancel</button>}
            </div>
          </fieldset>
          {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
        </form>
      </section>
      {loading && <p role="status">Loading…</p>}
      {!loading && !entries.length && !notice?.error && <p>{kind === 'notes' ? 'No notes yet.' : 'No messages yet.'}</p>}
      {entries.map((entry) => (
        <article className="card-surface designation-form" key={entry.id}>
          <h3>{entry.title}</h3>
          <p>{kind !== 'notes' && `${entry.author} · `}{new Date(entry.updated_at).toLocaleString('en-IN')}</p>
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{entry.body}</p>
          {entry.editable && <div className="action-row">
            <button className="tab-button" type="button" disabled={busy} onClick={() => setDraft(entry)}>Edit</button>
            <button className="tab-button" type="button" disabled={busy} onClick={() => removeEntry(entry)}>Delete</button>
          </div>}
        </article>
      ))}
    </div>
  );
}
