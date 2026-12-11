import { useEffect, useState } from 'react';
import { staffApi } from './staffApi';
import './DesignationMaster.css';

export default function EmployeeDirectory({ readOnly }) {
  const [employees, setEmployees] = useState([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(null);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    staffApi('employees', { signal: controller.signal })
      .then(setEmployees)
      .catch((error) => {
        if (!controller.signal.aborted) setNotice({ error: true, text: error.message });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [version]);

  async function saveEmployee(event) {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const { id, contact_name, email, mobile_no, is_active } = draft;
      await staffApi(`employees/${id}`, { method: 'PATCH', body: { contact_name, email, mobile_no, is_active } });
      setDraft(null);
      setNotice({ text: 'Employee updated.' });
      setVersion((current) => current + 1);
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setSaving(false);
    }
  }

  const query = search.trim().toLowerCase();
  const matches = employees.filter((employee) =>
    [employee.contact_name, employee.username, employee.role, employee.branch_name].some((value) => value?.toLowerCase().includes(query)));

  return (
    <div className="manage-section">
      {draft && <section className="card-surface">
        <form className="designation-form" onSubmit={saveEmployee}>
          <h3>Edit {draft.username}</h3>
          <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <div className="form-grid">
              <label className="field-group"><span>Contact name</span>
                <input required maxLength={255} value={draft.contact_name} onChange={(event) => setDraft({ ...draft, contact_name: event.target.value })} />
              </label>
              <label className="field-group"><span>Email</span>
                <input type="email" maxLength={255} value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
              </label>
              <label className="field-group"><span>Mobile number</span>
                <input type="tel" maxLength={255} value={draft.mobile_no} onChange={(event) => setDraft({ ...draft, mobile_no: event.target.value })} />
              </label>
              <label className="field-group"><span>Status</span>
                <select value={draft.is_active ? 'active' : 'inactive'} onChange={(event) => setDraft({ ...draft, is_active: event.target.value === 'active' })}>
                  <option value="active">Active</option><option value="inactive">Inactive</option>
                </select>
              </label>
            </div>
            <div className="action-row">
              <button type="submit" className="primary-button">Save changes</button>
              <button type="button" className="tab-button" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </fieldset>
        </form>
      </section>}
      <section className="card-surface">
        <div className="card-head">
          <label className="field-group"><span>Search by name, username, designation, or branch</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
          {loading && <p role="status">Loading employees…</p>}
          {!loading && !matches.length && !notice?.error && <p>No employees match your search.</p>}
        </div>
        {matches.length > 0 && <div className="table-scroll">
          <table className="designation-table">
            <thead><tr><th>Name</th><th>Username</th><th>Designation</th><th>Branch</th><th>Status</th>{!readOnly && <th>Actions</th>}</tr></thead>
            <tbody>{matches.map((employee) => (
              <tr key={employee.id}>
                <td>{employee.contact_name || '—'}</td><td>{employee.username}</td><td>{employee.role}</td>
                <td>{employee.branch_name || '—'}</td><td>{employee.is_active ? 'Active' : 'Inactive'}</td>
                {!readOnly && <td><button type="button" className="tab-button" aria-label={`Edit ${employee.username}`} disabled={saving} onClick={() => {
                  setDraft({ ...employee, contact_name: employee.contact_name ?? '', email: employee.email ?? '', mobile_no: employee.mobile_no ?? '' });
                  setNotice(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}>Edit</button></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>}
      </section>
    </div>
  );
}
