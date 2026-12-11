import { useEffect, useRef, useState } from 'react';
import { staffApi } from './staffApi';
import './DesignationMaster.css';

const initialForm = { first_name: '', last_name: '', mobile: '', email: '', address: '', branch_id: '' };
const formFields = [
  { key: 'first_name', label: 'First name', maxLength: 100, required: true },
  { key: 'last_name', label: 'Last name', maxLength: 100 },
  { key: 'mobile', label: 'Mobile number', maxLength: 10, type: 'tel', pattern: '[0-9]{10}', required: true },
  { key: 'email', label: 'Email', maxLength: 255, type: 'email' },
];

export default function MemberRegistration({ view, isAdmin, initialSearch = '' }) {
  const create = view === 'Customer Registration Request';
  const lookup = view === 'View Customer Enrollment';
  const review = !create && !lookup;
  const [form, setForm] = useState(initialForm);
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('Pending');
  const [search, setSearch] = useState(initialSearch);
  const [appliedSearch, setAppliedSearch] = useState(initialSearch);
  const [branches, setBranches] = useState([]);
  const [selection, setSelection] = useState(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(review || (create && isAdmin) || Boolean(initialSearch));
  const [version, setVersion] = useState(0);
  const pending = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const request = create && isAdmin ? staffApi('branches', { signal })
      : review ? staffApi(`member-registrations?status=${encodeURIComponent(status)}`, { signal })
      : lookup && appliedSearch ? staffApi(`member-registrations/customers?search=${encodeURIComponent(appliedSearch)}`, { signal })
      : Promise.resolve([]);
    request.then(result => {
      if (signal.aborted) return;
      if (create) setBranches(result);
      else setRows(result);
    }).catch(error => {
      if (!signal.aborted) {
        setRows([]);
        setNotice({ error: true, text: error.message });
      }
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [create, isAdmin, review, lookup, status, appliedSearch, version]);

  async function submitRegistration(event) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const body = { ...form, branch_id: form.branch_id ? Number(form.branch_id) : undefined };
      const submitted = JSON.stringify(body);
      if (pending.current?.submitted !== submitted) pending.current = { submitted, key: crypto.randomUUID() };
      const registration = await staffApi('member-registrations', { method: 'POST', body: { ...body, request_key: pending.current.key } });
      pending.current = null;
      setForm(current => ({ ...initialForm, branch_id: current.branch_id }));
      setNotice({ text: `Registration submitted. Reference ${registration.request_no}.` });
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision) {
    if (decision === 'Reject' && !reason.trim()) {
      setNotice({ error: true, text: 'Enter a reason before rejecting the application.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await staffApi(`member-registrations/${selection.id}/decision`, { method: 'PATCH', body: { decision, note: reason } });
      setNotice({ text: result.member_id ? `Registration approved. Customer ID ${result.member_id}. KYC is pending.` : 'Registration rejected.' });
      setSelection(null);
      setLoading(true);
      setVersion(current => current + 1);
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setBusy(false);
    }
  }

  return <div className="manage-section">
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {create && <section className="card-surface">
      <form className="designation-form" onSubmit={submitRegistration}>
        <fieldset disabled={busy || loading} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="form-grid">
            {isAdmin && <label className="field-group"><span>Branch</span><select required value={form.branch_id} onChange={event => setForm({ ...form, branch_id: event.target.value })}>
              <option value="">Select a branch</option>
              {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select></label>}
            {formFields.map(({ key, label, ...attributes }) => <label key={key} className="field-group"><span>{label}</span>
              <input {...attributes} value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} />
            </label>)}
            <label className="field-group"><span>Address</span><textarea rows={3} required maxLength={2000} value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} /></label>
          </div>
          <button className="primary-button">Submit registration</button>
        </fieldset>
      </form>
    </section>}
    {lookup && <section className="card-surface">
      <form className="designation-form" onSubmit={event => {
        event.preventDefault();
        if (!search.trim()) return;
        setNotice(null);
        setLoading(true);
        setAppliedSearch(search.trim());
        setVersion(current => current + 1);
      }}>
        <div className="form-grid"><label className="field-group"><span>Member ID or mobile number</span>
          <input type="search" required maxLength={100} value={search} onChange={event => setSearch(event.target.value)} />
        </label></div>
        <button className="primary-button" disabled={loading}>Search</button>
      </form>
    </section>}
    {review && <section className="card-surface card-head">
      <label className="field-group"><span>Request status</span><select value={status} disabled={busy} onChange={event => {
        setNotice(null);
        setSelection(null);
        setLoading(true);
        setStatus(event.target.value);
      }}>
        <option>Pending</option><option>Approved</option><option value="Reject">Rejected</option><option>All</option>
      </select></label>
    </section>}
    {review && selection && <section className="card-surface designation-form" aria-label="Registration details">
      <h3>{selection.member_name}</h3>
      <p>Mobile {selection.mobile}</p>
      {selection.email && <p>{selection.email}</p>}
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selection.address}</p>
      {selection.decision_note && <p>{selection.decision_note}</p>}
      {selection.status === 'Pending' && isAdmin && <>
        <p>Approval creates a customer record for separate KYC review.</p>
        <label className="field-group"><span>Decision note</span><textarea rows={2} maxLength={500} disabled={busy} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <div className="action-row">
          <button className="primary-button" disabled={busy} onClick={() => decide('Approved')}>Approve registration</button>
          <button className="tab-button" disabled={busy} onClick={() => decide('Reject')}>Reject</button>
        </div>
      </>}
      <button className="tab-button" disabled={busy} onClick={() => setSelection(null)}>Close</button>
    </section>}
    {loading && <p role="status">Loading…</p>}
    {!loading && !notice?.error && !rows.length && (review || (lookup && appliedSearch)) && <p>No records found.</p>}
    {!create && !loading && rows.length > 0 && <div className="card-surface table-scroll">
      <table className="designation-table"><thead><tr><th>{lookup ? 'Customer ID' : 'Reference'}</th><th>Name</th><th>Branch</th><th>Service center</th><th>Date</th>
        {review && <><th>Status</th><th>Customer ID</th><th>Actions</th></>}
      </tr></thead><tbody>{rows.map(row => <tr key={row.id}>
        <td>{lookup ? row.cif_number : row.request_no}</td><td>{lookup ? `${row.first_name ?? ''} ${row.last_name ?? ''}`.trim() : row.member_name}</td>
        <td>{row.branch_name || '—'}</td><td>{row.service_center_name || '—'}</td><td>{lookup ? row.enrollment_date : row.request_date}</td>
        {review && <><td>{row.status === 'Reject' ? 'Rejected' : row.status}</td><td>{row.member_id || '—'}</td><td>
          <button className="tab-button" disabled={busy} onClick={() => { setReason(''); setNotice(null); setSelection(row); }}>View</button>
        </td></>}
      </tr>)}</tbody></table>
    </div>}
  </div>;
}
