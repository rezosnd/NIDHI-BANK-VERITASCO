import { useEffect, useState } from 'react';
import { staffApi } from './staffApi';
import './DesignationMaster.css';

const fields = [
  { key: 'code', label: 'Product code', maxLength: 24, pattern: '[A-Za-z0-9\\-]+' },
  { key: 'name', label: 'Product name', maxLength: 150 },
  { key: 'category', label: 'Category', maxLength: 60 },
  { key: 'minimum_amount', label: 'Minimum amount (₹)', inputMode: 'decimal', pattern: '[0-9]{1,12}(\\.[0-9]{1,2})?' },
  { key: 'maximum_amount', label: 'Maximum amount (₹)', inputMode: 'decimal', pattern: '[0-9]{1,12}(\\.[0-9]{1,2})?' },
  { key: 'minimum_months', label: 'Minimum tenure (months)', type: 'number', min: 1, step: 1 },
  { key: 'maximum_months', label: 'Maximum tenure (months)', type: 'number', min: 1, step: 1 },
];
const initialProduct = { ...Object.fromEntries(fields.map(field => [field.key, ''])), terms: '' };

export default function LoanProducts({ create, onNavigate }) {
  const [form, setForm] = useState(initialProduct);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(!create);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    if (create) return;
    const controller = new AbortController();
    const { signal } = controller;
    staffApi('loan-products', { signal }).then(rows => {
      if (!signal.aborted) setProducts(rows);
    }).catch(error => {
      if (!signal.aborted) setNotice({ error: true, text: error.message });
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [create]);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const product = await staffApi('loan-products', { method: 'POST', body: {
        ...form, minimum_months: Number(form.minimum_months), maximum_months: Number(form.maximum_months),
      } });
      setForm(initialProduct);
      setNotice({ text: `Loan product ${product.code} saved.` });
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setSaving(false);
    }
  }

  return <div className="manage-section">
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {create ? <section className="card-surface">
      <form className="designation-form" onSubmit={save}>
        <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <div className="form-grid">{fields.map(({ key, label, ...attributes }) => <label key={key} className="field-group">
            <span>{label}</span><input {...attributes} required value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} />
          </label>)}</div>
          <label className="field-group"><span>Approved product terms</span><textarea required value={form.terms} rows={4} maxLength={2000} onChange={event => setForm({ ...form, terms: event.target.value })} /></label>
          <div className="action-row"><button className="primary-button">Save product</button>
            <button type="button" className="tab-button" onClick={() => onNavigate('View Loan Product')}>View products</button>
          </div>
        </fieldset>
      </form>
    </section> : <>
      {loading && <p role="status">Loading products…</p>}
      {!loading && !products.length && !notice?.error && <p>No loan products have been created.</p>}
      {products.map(product => <section key={product.id} className="card-surface designation-form">
        <h3>{product.code} · {product.name}</h3>
        <p>{product.category}</p>
        <p>₹{product.minimum_amount} to ₹{product.maximum_amount} · {product.minimum_months} to {product.maximum_months} months</p>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{product.terms}</p>
      </section>)}
    </>}
  </div>;
}
