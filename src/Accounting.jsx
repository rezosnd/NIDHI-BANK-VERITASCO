import { useEffect, useRef, useState } from 'react';
import { staffApi } from './staffApi';
import './DesignationMaster.css';

const accountTypes = ['Asset', 'Liability', 'Equity', 'Income', 'Expense'];
const emptyAccount = { code: '', name: '', account_type: 'Asset' };
const emptyLine = (key) => ({ key, account_id: '', debit: '', credit: '' });
const pad = (number) => String(number).padStart(2, '0');

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatAmount(paise) {
  const amount = BigInt(paise);
  const magnitude = amount < 0n ? -amount : amount;
  const whole = new Intl.NumberFormat('en-IN').format(magnitude / 100n);
  return `${amount < 0n ? '−' : ''}${whole}.${pad(magnitude % 100n)}`;
}

function statementBalance(row) {
  const debitBalance = BigInt(row.debit) - BigInt(row.credit);
  return ['Asset', 'Expense'].includes(row.account_type) ? debitBalance : -debitBalance;
}

function LedgerPicker({ accounts, value, onChange, required }) {
  return <select value={value} onChange={onChange} required={required}>
    <option value="">{required ? 'Select a ledger' : 'All ledgers'}</option>
    {accounts.map(account => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
  </select>;
}

export default function Accounting({ view, onNavigate }) {
  const accountForm = view === 'Create Ledger';
  const accountList = accountForm || view === 'View Ledger';
  const journalForm = view === 'Journal Voucher';
  const trialBalance = view === 'Trial Balance';
  const balanceSheet = view === 'Balance Sheet';
  const incomeStatement = view === 'Profit and Loss A/C';
  const statement = balanceSheet || incomeStatement;
  const dayBook = view === 'Day Book';
  const [accounts, setAccounts] = useState([]);
  const [rows, setRows] = useState([]);
  const [account, setAccount] = useState(emptyAccount);
  const [lines, setLines] = useState(() => [emptyLine(1), emptyLine(2)]);
  const [memo, setMemo] = useState('');
  const [postingDate, setPostingDate] = useState(today);
  const [filters, setFilters] = useState(() => ({ from: dayBook ? today() : '', to: dayBook ? today() : '', account: '' }));
  const [applied, setApplied] = useState(filters);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const nextKey = useRef(3);
  const submission = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams(Object.entries(applied).filter(([, value]) => value));
    const reportPath = incomeStatement ? 'income-statement' : trialBalance || balanceSheet ? 'trial-balance' : 'entries';
    const report = accountList || journalForm ? Promise.resolve([]) : staffApi(`accounting/${reportPath}?${params}`, { signal });
    const chart = trialBalance || dayBook || balanceSheet || incomeStatement ? Promise.resolve([]) : staffApi('accounting/accounts', { signal });
    Promise.all([chart, report]).then(([chartRows, reportRows]) => {
      if (!signal.aborted) {
        setAccounts(chartRows);
        setRows(reportRows);
      }
    }).catch(error => {
      if (!signal.aborted) setNotice({ error: true, text: error.message });
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [accountList, journalForm, trialBalance, dayBook, balanceSheet, incomeStatement, applied, version]);

  async function submitAccount(event) {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await staffApi('accounting/accounts', { method: 'POST', body: account });
      setAccount(emptyAccount);
      setNotice({ text: 'Ledger created.' });
      setVersion(current => current + 1);
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setSaving(false);
    }
  }

  async function postJournal(event) {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const data = { posting_date: postingDate, memo, lines: lines.map(line => ({
        account_id: Number(line.account_id), debit: line.debit || '0', credit: line.credit || '0',
      })) };
      const signature = JSON.stringify(data);
      if (submission.current?.signature !== signature) submission.current = { signature, id: crypto.randomUUID() };
      const journal = await staffApi('accounting/journals', { method: 'POST', body: { ...data, request_id: submission.current.id } });
      submission.current = null;
      setLines([emptyLine(nextKey.current++), emptyLine(nextKey.current++)]);
      setMemo('');
      setNotice({ text: `Journal ${journal.id} posted.` });
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setSaving(false);
    }
  }

  function changeLine(key, field, value) {
    setLines(current => current.map(line => line.key === key ? { ...line, [field]: value } : line));
  }

  const byType = Object.fromEntries(accountTypes.map(type => [type, rows.filter(row => row.account_type === type).reduce((sum, row) => sum + statementBalance(row), 0n)]));
  const netIncome = byType.Income - byType.Expense;
  const tableRows = accountList ? accounts : balanceSheet ? rows.filter(row => ['Asset', 'Liability', 'Equity'].includes(row.account_type)) : rows;
  const total = (field) => formatAmount(rows.reduce((sum, row) => sum + BigInt(row[field]), 0n));
  return <div className="manage-section">
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {accountForm && <section className="card-surface">
      <form className="designation-form" onSubmit={submitAccount}>
        <div className="form-grid">
          <label className="field-group"><span>Ledger code</span><input required maxLength={24} pattern="[A-Za-z0-9\-]+" value={account.code} onChange={event => setAccount({ ...account, code: event.target.value })} /></label>
          <label className="field-group"><span>Ledger name</span><input required maxLength={150} value={account.name} onChange={event => setAccount({ ...account, name: event.target.value })} /></label>
          <label className="field-group"><span>Account type</span><select value={account.account_type} onChange={event => setAccount({ ...account, account_type: event.target.value })}>
            {accountTypes.map(type => <option key={type}>{type}</option>)}
          </select></label>
        </div>
        <button className="primary-button" disabled={saving}>Create ledger</button>
      </form>
    </section>}
    {journalForm && <section className="card-surface">
      <form className="designation-form" onSubmit={postJournal}>
        {!loading && accounts.length < 2 && <p>Create at least two ledgers to post a journal. <button type="button" className="tab-button" onClick={() => onNavigate('Create Ledger')}>Create ledger</button></p>}
        <fieldset disabled={loading || saving || accounts.length < 2} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="form-grid">
            <label className="field-group"><span>Posting date</span><input type="date" required value={postingDate} onChange={event => setPostingDate(event.target.value)} /></label>
            <label className="field-group"><span>Narration</span><input required maxLength={255} value={memo} onChange={event => setMemo(event.target.value)} /></label>
          </div>
          {lines.map((line, index) => <div className="form-grid" key={line.key}>
            <label className="field-group"><span>Ledger {index + 1}</span><LedgerPicker required accounts={accounts} value={line.account_id} onChange={event => changeLine(line.key, 'account_id', event.target.value)} /></label>
            {['debit', 'credit'].map(side => <label className="field-group" key={side}><span>{side === 'debit' ? 'Debit (₹)' : 'Credit (₹)'}</span>
              <input inputMode="decimal" maxLength={15} pattern="[0-9]{1,12}(\.[0-9]{1,2})?" value={line[side]} onChange={event => changeLine(line.key, side, event.target.value)} />
            </label>)}
            {lines.length > 2 && <button type="button" className="tab-button" onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>Remove line {index + 1}</button>}
          </div>)}
          <div className="action-row">
            <button type="button" className="tab-button" disabled={lines.length >= 40} onClick={() => {
              const key = nextKey.current++;
              setLines(current => [...current, emptyLine(key)]);
            }}>Add line</button>
            <button className="primary-button">Post journal</button>
          </div>
        </fieldset>
      </form>
    </section>}
    {!accountList && !journalForm && <section className="card-surface">
      <form className="designation-form" onSubmit={event => {
        event.preventDefault();
        setNotice(null);
        setLoading(true);
        setApplied({ ...filters });
      }}>
        <div className="form-grid">
          {!trialBalance && !balanceSheet && <label className="field-group"><span>From</span><input type="date" value={filters.from} max={filters.to || undefined} onChange={event => setFilters({ ...filters, from: event.target.value })} /></label>}
          <label className="field-group"><span>{trialBalance || balanceSheet ? 'As of' : 'To'}</span><input type="date" value={filters.to} min={filters.from || undefined} onChange={event => setFilters({ ...filters, to: event.target.value })} /></label>
          {!trialBalance && !statement && !dayBook && <label className="field-group"><span>Ledger</span><LedgerPicker accounts={accounts} value={filters.account} onChange={event => setFilters({ ...filters, account: event.target.value })} /></label>}
        </div>
        <button className="primary-button" disabled={loading}>Run report</button>
      </form>
    </section>}
    {loading && <p role="status">Loading…</p>}
    {!loading && !journalForm && !tableRows.length && !notice?.error && <p>{accountList ? 'No ledgers have been created.' : 'No entries match the report filters.'}</p>}
    {!loading && !journalForm && (tableRows.length > 0 || (balanceSheet && rows.length > 0)) && <div className="card-surface table-scroll">
      <table className="designation-table">
        <thead><tr>
          {!accountList && !trialBalance && !statement && <><th>Date</th><th>Journal</th><th>Narration</th></>}
          <th>Ledger code</th><th>Ledger name</th>
          {(accountList || trialBalance || statement) && <th>Account type</th>}
          {statement ? <th>Balance (₹)</th> : !accountList && <><th>Debit (₹)</th><th>Credit (₹)</th></>}
        </tr></thead>
        <tbody>{tableRows.map(row => <tr key={row.id ?? `${row.journal_id}-${row.line_number}`}>
          {!accountList && !trialBalance && !statement && <><td>{row.posting_date}</td><td>{row.journal_id}</td><td>{row.memo}</td></>}
          <td>{row.code}</td><td>{row.name}</td>
          {(accountList || trialBalance || statement) && <td>{row.account_type}</td>}
          {statement ? <td>{formatAmount(statementBalance(row))}</td> : !accountList && <><td>{formatAmount(row.debit)}</td><td>{formatAmount(row.credit)}</td></>}
        </tr>)}</tbody>
        {trialBalance && <tfoot><tr><th colSpan={3}>Total</th><th>{total('debit')}</th><th>{total('credit')}</th></tr></tfoot>}
        {incomeStatement && <tfoot><tr><th colSpan={3}>Net profit or loss</th><th>{formatAmount(netIncome)}</th></tr></tfoot>}
        {balanceSheet && <tfoot>
          <tr><th colSpan={3}>Total assets</th><th>{formatAmount(byType.Asset)}</th></tr>
          <tr><th colSpan={3}>Unclosed earnings</th><th>{formatAmount(netIncome)}</th></tr>
          <tr><th colSpan={3}>Total liabilities and equity</th><th>{formatAmount(byType.Liability + byType.Equity + netIncome)}</th></tr>
        </tfoot>}
      </table>
    </div>}
  </div>;
}
