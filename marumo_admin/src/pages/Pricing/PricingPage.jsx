import { useCallback, useRef, useState } from 'react';
import { Edit2, Plus, RefreshCw, Save } from 'lucide-react';
import { useAdminStore } from '../../hooks/useAdminStore.jsx';
import { useLocale } from '../../i18n/useLocale.js';
import { adminApi, apiErrorMessage } from '../../utils/adminApi.js';
import { pricingApi } from '../../utils/pricingApi.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import './PricingPage.css';

const SCREENING_TYPES = ['REGULAR', 'EARLY_RELEASE', 'SNEAK_SHOW', 'SPECIAL_EVENT'];
const TABS = [['rules', 'Bảng giá', 'Base fares'], ['surcharges', 'Phụ thu ghế', 'Seat adjustments'], ['overrides', 'Giá suất chiếu', 'Showtime overrides'], ['preview', 'Xem trước', 'Preview'], ['history', 'Lịch sử', 'History'], ['policy', 'Điều kiện ưu đãi', 'Promotion policy']];
const EMPTY_OPTIONS = { branches: [], formats: [], seatTypes: [] };

function Field({ label, children, wide = false }) {
  return <label className={`pricing-field${wide ? ' pricing-field--wide' : ''}`}><span>{label}</span>{children}</label>;
}

function Choice({ name, value, choices, empty, required = false }) {
  return <select className="form-control" name={name} defaultValue={value ?? ''} required={required}>
    {empty !== undefined ? <option value="">{empty}</option> : null}
    {choices.map(choice => <option key={choice.id ?? choice.code ?? choice} value={choice.id ?? choice.code ?? choice}>{choice.name ?? choice}</option>)}
  </select>;
}

function localToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function RuleEditor({ kind, editing, options, disabled, onSave, onCancel, l }) {
  const row = editing ?? {};
  const base = kind === 'rules';
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const nullable = key => String(form.get(key) ?? '').trim() || null;
    const input = { ruleName: String(form.get('ruleName')).trim(), branchId: nullable('branchId'),
      formatId: nullable('formatId') === null ? null : Number(form.get('formatId')), screeningTypeCode: nullable('screeningTypeCode'),
      effectiveFrom: String(form.get('effectiveFrom')), effectiveTo: nullable('effectiveTo'), priority: Number(form.get('priority')), isActive: form.has('isActive') };
    if (base) Object.assign(input, { basePrice: String(form.get('basePrice')), currencyCode: 'VND', dayOfWeek: nullable('dayOfWeek') === null ? null : Number(form.get('dayOfWeek')),
      startTime: nullable('startTime'), endTime: nullable('endTime'), ticketTypeId: nullable('ticketTypeId'), includesSeatAdjustment: form.has('includesSeatAdjustment') });
    else Object.assign(input, { seatTypeCode: String(form.get('seatTypeCode')), adjustmentType: String(form.get('adjustmentType')),
      adjustmentValue: String(form.get('adjustmentValue')), pairPricingMode: nullable('pairPricingMode') });
    await onSave(input);
  }
  return <form className="pricing-card" onSubmit={submit}>
    <h2>{editing ? l('Sửa quy tắc', 'Edit rule') : l('Thêm quy tắc', 'Add rule')}</h2>
    <fieldset className="pricing-fields" disabled={disabled}>
      <Field label={l('Tên quy tắc', 'Rule name')}><input className="form-control" name="ruleName" defaultValue={row.ruleName ?? ''} required maxLength={150} /></Field>
      <Field label={l('Chi nhánh', 'Branch')}><Choice name="branchId" value={row.branchId} choices={options.branches} empty={l('Toàn hệ thống', 'All branches')} /></Field>
      <Field label={l('Định dạng', 'Screening format')}><Choice name="formatId" value={row.formatId} choices={options.formats} empty={l('Mọi định dạng', 'All formats')} /></Field>
      <Field label={l('Loại suất chiếu', 'Screening type')}><Choice name="screeningTypeCode" value={row.screeningTypeCode} choices={SCREENING_TYPES} empty={l('Mọi loại', 'All types')} /></Field>
      {base ? <>
        <Field label={l('Giá cơ bản (VND)', 'Base fare (VND)')}><input className="form-control" name="basePrice" type="number" min="0" max="9999999999.99" step="0.01" defaultValue={row.basePrice ?? ''} required /></Field>
        <Field label={l('Ngày trong tuần', 'Day of week')}><Choice name="dayOfWeek" value={row.dayOfWeek} choices={Array.from({ length: 7 }, (_, index) => ({ id: index, name: l(['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'][index], ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][index]) }))} empty={l('Mọi ngày', 'Every day')} /></Field>
        <Field label={l('Giờ bắt đầu khung', 'Time window from')}><input className="form-control" name="startTime" type="time" defaultValue={row.startTime ?? ''} /></Field>
        <Field label={l('Giờ kết thúc khung', 'Time window until')}><input className="form-control" name="endTime" type="time" defaultValue={row.endTime ?? ''} /></Field>
        <Field label={l('Mã loại vé (để trống nếu không giới hạn)', 'Ticket type code (optional)')}><input className="form-control" name="ticketTypeId" maxLength={30} pattern="[A-Za-z0-9_-]+" defaultValue={row.ticketTypeId ?? ''} /></Field>
        <label className="pricing-check"><input name="includesSeatAdjustment" type="checkbox" defaultChecked={row.includesSeatAdjustment ?? false} />{l('Giá đã bao gồm điều chỉnh loại ghế', 'Fare includes seat adjustment')}</label>
      </> : <>
        <Field label={l('Loại ghế/vị trí', 'Seat or space type')}><Choice name="seatTypeCode" value={row.seatTypeCode} choices={options.seatTypes.map(type => ({ id: type.code, name: `${type.name} (${type.code})` }))} empty={l('Chọn loại ghế', 'Choose seat type')} required /></Field>
        <Field label={l('Cách điều chỉnh', 'Adjustment mode')}><Choice name="adjustmentType" value={row.adjustmentType ?? 'FIXED_AMOUNT'} choices={[{ id: 'FIXED_AMOUNT', name: l('Cộng số tiền', 'Add amount') }, { id: 'PERCENTAGE', name: l('Cộng phần trăm', 'Add percentage') }, { id: 'OVERRIDE', name: l('Thay giá vị trí', 'Replace seat fare') }]} /></Field>
        <Field label={l('Giá trị điều chỉnh', 'Adjustment value')}><input className="form-control" name="adjustmentValue" type="number" min="0" max="9999999999.99" step="0.01" defaultValue={row.adjustmentValue ?? ''} required /></Field>
        <Field label={l('Đơn vị giá ghế đôi', 'Couple pricing unit')}><Choice name="pairPricingMode" value={row.pairPricingMode} choices={[{ id: 'PAIR_TOTAL', name: l('Tổng cả cặp', 'Total per pair') }, { id: 'PER_PERSON', name: l('Mỗi người', 'Per person') }]} empty={l('Không áp dụng', 'Not applicable')} /></Field>
      </>}
      <Field label={l('Có hiệu lực từ', 'Effective from')}><input className="form-control" name="effectiveFrom" type="date" defaultValue={row.effectiveFrom ?? localToday()} required /></Field>
      <Field label={l('Có hiệu lực đến (bao gồm ngày này)', 'Effective through (inclusive)')}><input className="form-control" name="effectiveTo" type="date" defaultValue={row.effectiveTo ?? ''} /></Field>
      <Field label={l('Độ ưu tiên', 'Priority')}><input className="form-control" name="priority" type="number" min="0" max="32767" step="1" defaultValue={row.priority ?? 0} required /></Field>
      <label className="pricing-check"><input name="isActive" type="checkbox" defaultChecked={row.isActive ?? true} />{l('Đang áp dụng', 'Active')}</label>
    </fieldset>
    <div className="pricing-actions"><Button variant="secondary" onClick={onCancel} disabled={disabled}>{l('Đóng', 'Close')}</Button><Button type="submit" disabled={disabled}><Save size={15} />{l('Lưu quy tắc', 'Save rule')}</Button></div>
  </form>;
}

function RulesPanel({ kind, rows, options, busy, canWrite, save, l, money }) {
  const [editor, setEditor] = useState(null);
  const [revision, setRevision] = useState(0);
  const branch = id => options.branches.find(item => item.id === id)?.name ?? l('Toàn hệ thống', 'All branches');
  return <div className="pricing-stack">
    <div className="pricing-toolbar"><p className="pricing-note">{l('Giá áp dụng theo ngày và giờ bắt đầu suất chiếu (Asia/Saigon). Quy tắc xung đột sẽ bị từ chối.', 'Rules use the showtime start date and time (Asia/Saigon). Conflicting rules are rejected.')}</p><Button disabled={busy || !canWrite} onClick={() => { setRevision(value => value + 1); setEditor({ row: null }); }}><Plus size={16} />{l('Thêm quy tắc', 'Add rule')}</Button></div>
    {editor ? <RuleEditor key={`${kind}-${revision}`} kind={kind} editing={editor.row} options={options} disabled={busy} l={l} onCancel={() => setEditor(null)} onSave={async input => { if (await save(() => pricingApi.saveRule(kind, editor.row?.id, input))) setEditor(null); }} /> : null}
    <div className="pricing-card pricing-table-wrap"><table className="pricing-table"><thead><tr><th>{l('Quy tắc', 'Rule')}</th><th>{l('Phạm vi', 'Scope')}</th><th>{l('Giá / điều chỉnh', 'Fare / adjustment')}</th><th>{l('Hiệu lực', 'Effective dates')}</th><th>{l('Trạng thái', 'Status')}</th><th>{l('Thao tác', 'Actions')}</th></tr></thead><tbody>
      {rows.map(row => <tr key={row.id}><td><strong>{row.ruleName}</strong><small>#{row.id} · {l('Ưu tiên', 'Priority')} {row.priority}</small></td><td>{branch(row.branchId)}<small>{options.formats.find(item => item.id === row.formatId)?.name ?? l('Mọi định dạng', 'All formats')} · {row.screeningTypeCode ?? l('Mọi loại', 'All types')}</small><small>{kind === 'rules' ? `${row.dayOfWeek === null ? l('Mọi ngày', 'Every day') : row.dayOfWeek} ${row.startTime ?? ''}${row.endTime ? `–${row.endTime}` : ''}` : row.seatTypeCode}</small></td><td>{kind === 'rules' ? money(row.basePrice) : row.adjustmentType === 'PERCENTAGE' ? `${row.adjustmentValue}%` : money(row.adjustmentValue)}<small>{kind === 'surcharges' ? `${row.adjustmentType} · ${row.pairPricingMode ?? ''}` : row.includesSeatAdjustment ? l('Đã gồm điều chỉnh ghế', 'Includes seat adjustment') : ''}</small></td><td>{row.effectiveFrom}<small>{row.effectiveTo ?? l('Không kết thúc', 'No end date')}</small></td><td><span className={`pricing-status ${row.isActive ? 'pricing-status--active' : ''}`}>{row.isActive ? l('Áp dụng', 'Active') : l('Ngừng áp dụng', 'Inactive')}</span></td><td><div className="pricing-row-actions"><Button size="sm" variant="secondary" disabled={busy || !canWrite} onClick={() => { setRevision(value => value + 1); setEditor({ row }); }} ariaLabel={l('Sửa quy tắc', 'Edit rule')}><Edit2 size={14} /></Button><Button size="sm" variant="secondary" disabled={busy || !canWrite} onClick={() => save(() => pricingApi.saveRule(kind, row.id, { isActive: !row.isActive }))}>{row.isActive ? l('Ngừng', 'Disable') : l('Bật', 'Enable')}</Button></div></td></tr>)}
      {!rows.length ? <tr><td colSpan={6} className="pricing-empty">{l('Chưa có quy tắc. Thêm bảng giá và phụ thu đã được phê duyệt.', 'No rules yet. Add approved fares and seat adjustments.')}</td></tr> : null}
    </tbody></table></div>
  </div>;
}

function ShowtimeChoice({ value, onChange, showtimes, l }) {
  return <Field label={l('Suất chiếu', 'Showtime')}><select className="form-control" value={value} onChange={onChange} required><option value="">{l('Chọn suất chiếu', 'Choose a showtime')}</option>{showtimes.map(row => <option key={row.id} value={row.id}>{row.showtimeCode} · {row.startAt?.replace('T', ' ')} · #{row.id}</option>)}</select></Field>;
}

function OverridesPanel({ showtimes, busy, canWrite, save, l, money }) {
  const [showtimeId, setShowtimeId] = useState('');
  const [rows, setRows] = useState([]);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  async function load(id) {
    const current = ++sequence.current;
    setShowtimeId(id); setRows([]); setEditing(null); setError('');
    if (!id) return;
    setLoading(true);
    try { const result = await pricingApi.overrides(id); if (current === sequence.current) setRows(result); }
    catch (failure) { if (current === sequence.current) setError(apiErrorMessage(failure)); }
    finally { if (current === sequence.current) setLoading(false); }
  }
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { ruleCode: String(form.get('ruleCode')), ruleName: String(form.get('ruleName')), overrideMode: String(form.get('overrideMode')),
      amount: String(form.get('amount')), reason: String(form.get('reason')), priority: Number(form.get('priority')), isActive: form.has('isActive') };
    if (await save(() => pricingApi.saveOverride(showtimeId, editing?.id, input))) await load(showtimeId);
  }
  const selected = showtimes.find(row => row.id === showtimeId);
  return <div className="pricing-stack">
    <div className="pricing-card"><ShowtimeChoice value={showtimeId} onChange={event => load(event.target.value)} showtimes={showtimes} l={l} /><p className="pricing-note">{l('Giá thay thế đổi giá cơ bản. Điều chỉnh cộng thêm chỉ áp dụng một lần; luôn ghi lý do.', 'Replacement changes the base fare. Additive adjustments apply once. A reason is required.')}</p>
      {selected ? <form className="pricing-toolbar" key={showtimeId} onSubmit={async event => { event.preventDefault(); const type = new FormData(event.currentTarget).get('screeningTypeCode'); await save(() => adminApi.showtimes.update(showtimeId, { screeningTypeCode: type })); }}><Field label={l('Loại suất chiếu chính', 'Primary screening type')}><Choice name="screeningTypeCode" value={selected.screeningTypeCode ?? 'REGULAR'} choices={SCREENING_TYPES} /></Field><Button type="submit" disabled={busy || !canWrite}>{l('Lưu loại suất', 'Save screening type')}</Button></form> : null}
    </div>
    {error ? <p className="pricing-error" role="alert">{error}</p> : null}
    {showtimeId && !loading && !error ? <form className="pricing-card" key={`${showtimeId}-${editing?.id ?? 'new'}`} onSubmit={submit}><h2>{editing ? l('Sửa ghi đè', 'Edit override') : l('Thêm giá ghi đè', 'Add override')}</h2><fieldset className="pricing-fields" disabled={busy || !canWrite}>
      <Field label={l('Mã quy tắc', 'Rule code')}><input className="form-control" name="ruleCode" defaultValue={editing?.ruleCode ?? ''} maxLength={40} required /></Field>
      <Field label={l('Tên', 'Name')}><input className="form-control" name="ruleName" defaultValue={editing?.ruleName ?? ''} maxLength={150} required /></Field>
      <Field label={l('Cách áp dụng', 'Override mode')}><Choice name="overrideMode" value={editing?.overrideMode ?? 'REPLACE_BASE_PRICE'} choices={[{ id: 'REPLACE_BASE_PRICE', name: l('Thay giá cơ bản', 'Replace base fare') }, { id: 'ADD_ADJUSTMENT', name: l('Cộng điều chỉnh', 'Add adjustment') }]} /></Field>
      <Field label={l('Số tiền (VND)', 'Amount (VND)')}><input className="form-control" name="amount" type="number" step="0.01" min="-9999999999.99" max="9999999999.99" defaultValue={editing?.amount ?? ''} required /></Field>
      <Field label={l('Lý do', 'Reason')} wide><textarea className="form-control" name="reason" maxLength={1000} rows={2} defaultValue={editing?.reason ?? ''} required /></Field>
      <Field label={l('Độ ưu tiên', 'Priority')}><input className="form-control" name="priority" type="number" min="0" max="32767" defaultValue={editing?.priority ?? 0} required /></Field>
      <label className="pricing-check"><input type="checkbox" name="isActive" defaultChecked={editing?.isActive ?? true} />{l('Áp dụng', 'Active')}</label>
    </fieldset><div className="pricing-actions">{editing ? <Button variant="secondary" disabled={busy} onClick={() => setEditing(null)}>{l('Hủy sửa', 'Cancel edit')}</Button> : null}<Button type="submit" disabled={busy || !canWrite}><Save size={15} />{l('Lưu ghi đè', 'Save override')}</Button></div></form> : null}
    {loading ? <p className="pricing-note">{l('Đang tải...', 'Loading...')}</p> : null}
    <div className="pricing-card pricing-table-wrap"><table className="pricing-table"><thead><tr><th>{l('Quy tắc', 'Rule')}</th><th>{l('Cách áp dụng', 'Mode')}</th><th>{l('Số tiền', 'Amount')}</th><th>{l('Lý do', 'Reason')}</th><th>{l('Trạng thái', 'Status')}</th><th /></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td>{row.ruleName}<small>{row.ruleCode} · {row.priority}</small></td><td>{row.overrideMode ?? row.adjustmentType}</td><td>{money(row.amount)}</td><td>{row.reason}</td><td>{row.isActive ? l('Áp dụng', 'Active') : l('Ngừng', 'Inactive')}</td><td><Button size="sm" variant="secondary" disabled={busy || !canWrite || !row.overrideMode} onClick={() => setEditing(row)}>{l('Sửa', 'Edit')}</Button></td></tr>)}{!rows.length ? <tr><td colSpan={6} className="pricing-empty">{l('Chưa có giá ghi đè cho suất chiếu đã chọn.', 'No overrides for the selected showtime.')}</td></tr> : null}</tbody></table></div>
  </div>;
}

function PreviewPanel({ showtimes, l, money }) {
  const [showtimeId, setShowtimeId] = useState('');
  const [seats, setSeats] = useState([]);
  const [selected, setSelected] = useState([]);
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  async function choose(id) {
    const current = ++sequence.current;
    setShowtimeId(id); setSeats([]); setSelected([]); setQuote(null); setError('');
    if (!id) return;
    setBusy(true);
    try { const rows = await pricingApi.seats(id); if (current === sequence.current) setSeats(rows); }
    catch (failure) { if (current === sequence.current) setError(apiErrorMessage(failure)); }
    finally { if (current === sequence.current) setBusy(false); }
  }
  function toggleSeat(seat, checked) {
    const groupIds = seat.pairGroupId
      ? seats.filter(candidate => candidate.pairGroupId === seat.pairGroupId).map(candidate => candidate.id)
      : [seat.id];
    setSelected(previous => checked
      ? [...new Set([...previous, ...groupIds])]
      : previous.filter(id => !groupIds.includes(id)));
    setQuote(null);
  }
  async function preview(event) {
    event.preventDefault(); setBusy(true); setError(''); setQuote(null);
    try { setQuote(await pricingApi.preview({ showtimeId, seatIds: selected })); }
    catch (failure) { setError(apiErrorMessage(failure)); }
    finally { setBusy(false); }
  }
  return <div className="pricing-stack"><form className="pricing-card" onSubmit={preview}><ShowtimeChoice value={showtimeId} onChange={event => choose(event.target.value)} showtimes={showtimes} l={l} /><p className="pricing-note">{l('Chọn vị trí để lấy báo giá từ backend. Xem trước không tạo booking và không giữ ghế.', 'Select seats to request backend pricing. Preview creates no booking and holds no seats.')}</p><div className="pricing-seat-options">{seats.map(seat => { const groupUnavailable = seat.pairGroupId ? seats.some(candidate => candidate.pairGroupId === seat.pairGroupId && candidate.status === 'UNAVAILABLE') : seat.status === 'UNAVAILABLE'; return <label key={seat.id} className={`pricing-seat-choice ${selected.includes(seat.id) ? 'pricing-seat-choice--selected' : ''}`}><input type="checkbox" checked={selected.includes(seat.id)} disabled={busy || groupUnavailable} onChange={event => toggleSeat(seat, event.target.checked)} /><span>{seat.code}<small>{seat.typeCode}{seat.status !== 'AVAILABLE' ? ` · ${seat.status}` : ''}</small></span></label>; })}</div><div className="pricing-actions"><Button type="submit" disabled={busy || !selected.length}>{l('Tính giá', 'Calculate price')}</Button></div></form>
    {error ? <p className="pricing-error" role="alert">{error}</p> : null}
    {quote ? <div className="pricing-card pricing-table-wrap"><h2>{l('Chi tiết báo giá', 'Price breakdown')}</h2><table className="pricing-table"><thead><tr><th>{l('Vị trí', 'Seats')}</th><th>{l('Giá cơ bản', 'Base fare')}</th><th>{l('Điều chỉnh ghế', 'Seat adjustment')}</th><th>{l('Điều chỉnh suất', 'Showtime adjustment')}</th><th>{l('Giảm giá', 'Discount')}</th><th>{l('Thành tiền', 'Total')}</th></tr></thead><tbody>{quote.items.map((item, index) => { const price = item.pricing ?? item; const seatCodes = item.seatCodes ?? (item.seatIds ?? []).map(id => seats.find(seat => seat.id === id)?.code ?? id); return <tr key={(item.seatIds ?? []).join(',') || index}><td>{seatCodes.join(', ')}<small>{item.seatType}{item.pairPricingMode ? ` · ${item.pairPricingMode}` : ''}</small></td><td>{money(price.basePrice)}</td><td>{money(price.seatAdjustment)}</td><td>{money((price.screenFormatAdjustment ?? 0) + (price.movieOrEventAdjustment ?? 0))}</td><td>{money(price.discountAmount)}</td><td>{money(price.finalPrice)}</td></tr>; })}</tbody></table><strong className="pricing-total">{l('Tổng cộng', 'Total')}: {money(quote.totalAmount)}</strong></div> : null}
  </div>;
}

function PolicyPanel({ promotions, options, busy, canWrite, save, l }) {
  const [promotionId, setPromotionId] = useState('');
  const [policy, setPolicy] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  async function load(id) {
    const current = ++sequence.current;
    setPromotionId(id); setPolicy(null); setError('');
    if (!id) return;
    setLoading(true);
    try { const value = await pricingApi.promotionPolicy(id); if (current === sequence.current) setPolicy(value); }
    catch (failure) { if (current === sequence.current) setError(apiErrorMessage(failure)); }
    finally { if (current === sequence.current) setLoading(false); }
  }
  return <div className="pricing-stack"><div className="pricing-card"><Field label={l('Chương trình ưu đãi', 'Promotion')}><select className="form-control" value={promotionId} onChange={event => load(event.target.value)}><option value="">{l('Chọn chương trình', 'Choose a promotion')}</option>{promotions.map(row => <option key={row.id} value={row.id}>{row.code} · {row.title}</option>)}</select></Field><p className="pricing-note">{l('Mặc định chỉ áp dụng suất Regular; loại ghế không giới hạn. Bỏ chọn toàn bộ loại suất để loại trừ mọi suất. Chính sách này không cộng dồn nhiều ưu đãi.', 'The default permits Regular screenings and all seat types. Clearing every screening type excludes all screenings. This policy does not stack promotions.')}</p></div>
    {error ? <p className="pricing-error" role="alert">{error}</p> : null}
    {loading ? <p className="pricing-note">{l('Đang tải...', 'Loading...')}</p> : null}
    {policy ? <form className="pricing-card" key={promotionId} onSubmit={async event => { event.preventDefault(); const form = new FormData(event.currentTarget); const input = { allowedScreeningTypes: form.getAll('screeningType'), allowedSeatTypes: form.has('allSeatTypes') ? null : form.getAll('seatType') }; if (await save(() => pricingApi.savePromotionPolicy(promotionId, input))) await load(promotionId); }}><fieldset className="pricing-fields" disabled={busy || !canWrite}><div className="pricing-field"><span>{l('Loại suất được áp dụng', 'Eligible screening types')}</span>{SCREENING_TYPES.map(type => <label className="pricing-check" key={type}><input type="checkbox" name="screeningType" value={type} defaultChecked={(policy.allowedScreeningTypes ?? ['REGULAR']).includes(type)} />{type}</label>)}</div><div className="pricing-field"><span>{l('Loại ghế được áp dụng', 'Eligible seat types')}</span><label className="pricing-check"><input type="checkbox" name="allSeatTypes" defaultChecked={policy.allowedSeatTypes === null} />{l('Mọi loại ghế', 'All seat types')}</label>{options.seatTypes.map(type => <label className="pricing-check" key={type.code}><input type="checkbox" name="seatType" value={type.code} defaultChecked={policy.allowedSeatTypes?.includes(type.code) ?? false} />{type.name} ({type.code})</label>)}</div></fieldset><div className="pricing-actions"><Button type="submit" disabled={busy || !canWrite}><Save size={15} />{l('Lưu điều kiện', 'Save policy')}</Button></div></form> : null}
  </div>;
}

export function PricingPage() {
  const { hasPermission, pushToast, expireSession } = useAdminStore();
  const { locale } = useLocale();
  const l = (vi, en) => locale === 'en' ? en : vi;
  const money = value => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 2 }).format(value ?? 0);
  const [tab, setTab] = useState('rules');
  const [data, setData] = useState({ rules: [], surcharges: [], history: [], showtimes: [], promotions: [], options: EMPTY_OPTIONS });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef(null);
  const mounted = useRef(false);
  const canWrite = hasPermission('showtime.create') || hasPermission('showtime.update');
  const canReadPromotions = hasPermission('promotion.view') || hasPermission('promotion.create') || hasPermission('promotion.update');
  const canWritePromotions = hasPermission('promotion.create') || hasPermission('promotion.update');
  const load = useCallback(async signal => {
    setLoading(true); setError('');
    try {
      const [options, rules, surcharges, history, showtimes, promotions] = await Promise.all([
        pricingApi.options({ signal }), pricingApi.rules('rules', { signal }), pricingApi.rules('surcharges', { signal }), pricingApi.history({ signal }),
        adminApi.showtimes.listAll({ signal }), canReadPromotions ? adminApi.promotions.listAll({}, { signal }) : Promise.resolve([]),
      ]);
      if (signal.aborted) return;
      setData({ options, rules, surcharges, history, showtimes, promotions }); setUncertain(false);
    } catch (failure) {
      if (signal.aborted) return;
      setError(apiErrorMessage(failure)); expireSession(failure);
    } finally { if (!signal.aborted) setLoading(false); }
  }, [canReadPromotions, expireSession]);
  const refresh = useCallback(() => {
    controller.current?.abort(); controller.current = new AbortController();
    return load(controller.current.signal);
  }, [load]);
  const pageRef = useCallback(node => {
    if (!node) return;
    mounted.current = true; void refresh();
    return () => { mounted.current = false; controller.current?.abort(); };
  }, [refresh]);
  async function save(operation) {
    if (saving || uncertain) return false;
    setSaving(true); setError('');
    try {
      await operation();
      if (!mounted.current) return false;
      pushToast(l('Đã lưu cấu hình giá.', 'Pricing configuration saved.'));
      await refresh();
      return true;
    } catch (failure) {
      if (mounted.current) { setError(apiErrorMessage(failure)); setUncertain(Boolean(failure.outcomeUnknown)); expireSession(failure); }
      return false;
    } finally { if (mounted.current) setSaving(false); }
  }
  const busy = saving || uncertain || loading;
  return <div className="admin-content pricing-page" ref={pageRef}>
    <PageHeader title={l('Quản lý giá vé', 'Ticket pricing')} subtitle={l('Bảng giá, phụ thu và giá ghi đè được backend kiểm tra trước khi áp dụng.', 'Backend-validated base fares, seat adjustments and showtime overrides.')} actions={<Button variant="secondary" onClick={refresh} disabled={saving || loading}><RefreshCw size={16} />{l('Tải lại', 'Refresh')}</Button>} />
    <div className="pricing-tabs" role="tablist" aria-label={l('Chức năng quản lý giá', 'Pricing sections')}>{TABS.filter(([key]) => key !== 'policy' || canReadPromotions).map(([key, vi, en]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={`pricing-tab ${tab === key ? 'pricing-tab--active' : ''}`} disabled={saving} onClick={() => { setTab(key); setError(''); }}>{l(vi, en)}</button>)}</div>
    {error ? <div className="pricing-error" role="alert">{error}</div> : null}
    {uncertain ? <div className="pricing-warning" role="alert">{l('Chưa xác định được kết quả lưu. Tải lại và kiểm tra cấu hình trước khi gửi thêm thay đổi.', 'The save outcome is unknown. Refresh and inspect the configuration before making another change.')}</div> : null}
    {loading ? <p className="pricing-note" role="status">{l('Đang tải cấu hình giá...', 'Loading pricing configuration...')}</p> : null}
    {tab === 'rules' || tab === 'surcharges' ? <RulesPanel key={tab} kind={tab} rows={data[tab]} options={data.options} busy={busy} canWrite={canWrite} save={save} l={l} money={money} /> : null}
    {tab === 'overrides' ? <OverridesPanel showtimes={data.showtimes} busy={busy} canWrite={canWrite} save={save} l={l} money={money} /> : null}
    {tab === 'preview' ? <PreviewPanel showtimes={data.showtimes} l={l} money={money} /> : null}
    {tab === 'policy' ? <PolicyPanel promotions={data.promotions} options={data.options} busy={busy} canWrite={canWritePromotions} save={save} l={l} /> : null}
    {tab === 'history' ? <div className="pricing-card pricing-table-wrap"><table className="pricing-table"><thead><tr><th>{l('Thời điểm', 'Time')}</th><th>{l('Người thực hiện', 'Actor')}</th><th>{l('Thao tác', 'Action')}</th><th>{l('Đối tượng', 'Entity')}</th><th>{l('Chi tiết', 'Details')}</th></tr></thead><tbody>{[...data.history].reverse().map(row => <tr key={row.id}><td>{new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(row.createdAt))}</td><td>{row.userName ?? row.userId}</td><td>{row.action}</td><td>{row.entityType} #{row.entityId}</td><td><details><summary>{l('Xem thay đổi', 'View change')}</summary><pre>{JSON.stringify({ before: row.oldValues, after: row.newValues }, null, 2)}</pre></details></td></tr>)}{!data.history.length ? <tr><td colSpan={5} className="pricing-empty">{l('Chưa có thay đổi được ghi nhận.', 'No changes recorded yet.')}</td></tr> : null}</tbody></table></div> : null}
  </div>;
}
