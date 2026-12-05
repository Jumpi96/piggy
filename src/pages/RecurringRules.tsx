import { useState, useEffect } from 'react';
import { fetchRecurringRules, insertRecurringRule, updateRecurringRule, deleteRecurringRule, fetchCurrencies, fetchDistinctTags, fetchRecentTags, fetchCreditCards } from '../lib/api';
import { calculateEndDate } from '../lib/recurrence';
import { getTodayLocalDate, formatLocalDate } from '../lib/dates';
import { cn, normalizeForComparison } from '../lib/utils';
import { sortCreditCards } from '../lib/creditCards';
import { CATEGORIES, PAYMENT_METHODS } from '../lib/constants';
import { evaluateAmountExpression } from '../lib/amountExpression';
import { AmountInput } from '../components/AmountInput';
import { CategoryPills } from '../components/CategoryPills';
import { ChoicePills } from '../components/ChoicePills';
import { DirectionToggle } from '../components/DirectionToggle';
import { FormSheet } from '../components/FormSheet';
import { SaveBar } from '../components/SaveBar';
import { TagField } from '../components/TagField';
import { fieldClass, labelClass } from '../components/formStyles';
import type { RecurringRule, Currency, ScheduleType, CreditCard, PaymentMethod } from '../types';
import { Plus, Trash2, Edit2, Copy, Loader2, Info, HelpCircle } from 'lucide-react';

const SCHEDULE_TYPES = [
    { value: 'monthly_day', label: 'Monthly on Date' },
    { value: 'every_n_days', label: 'Every N Days' },
    { value: 'every_n_months', label: 'Every N Months' }
];

import { useSyncData } from '../hooks/useSyncData';

export function RecurringRulesPage() {
    const [rules, setRules] = useState<RecurringRule[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [showForm, setShowForm] = useState(false);

    // Subscribe to sync data
    const lastDataUpdate = useSyncData();

    // Form State
    const [editingId, setEditingId] = useState<string | null>(null);
    const [formData, setFormData] = useState<Partial<RecurringRule>>({
        direction: 'expense',
        currency_code: 'USD',
        payment_method: 'cash',
        schedule_type: 'monthly_day',
        schedule_config: { n: 1 },
        active: true,
        note: '',
        start_date: getTodayLocalDate(),
        end_date: null
    });
    // Raw amount text so calculator expressions ("100+20") survive until submit
    const [amountInput, setAmountInput] = useState('');

    // Tag choices
    const [allTags, setAllTags] = useState<string[]>([]);
    const [recentTags, setRecentTags] = useState<string[]>([]);

    const [occurrencesHelper, setOccurrencesHelper] = useState<string>('');

    const [currencies, setCurrencies] = useState<Currency[]>([]);
    const [creditCards, setCreditCards] = useState<CreditCard[]>([]);

    const load = async () => {
        setIsLoading(true);
        try {
            const [r, c, t, cards, recent] = await Promise.all([
                fetchRecurringRules(),
                fetchCurrencies(),
                fetchDistinctTags(),
                fetchCreditCards(true),
                fetchRecentTags()
            ]);
            setRules(r);
            const sortedCurrencies = c.sort((a, b) => a.code.localeCompare(b.code));
            setCurrencies(sortedCurrencies);
            setCreditCards(sortCreditCards(cards));
            if (sortedCurrencies.length > 0 && !formData.id) {
                setFormData(prev => ({ ...prev, currency_code: sortedCurrencies[0].code }));
            }
            setAllTags(t);
            setRecentTags(recent);
        } catch (err) {
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => { load(); }, [lastDataUpdate]);


    const handleCalculateEndDate = () => {
        const count = parseInt(occurrencesHelper);
        if (isNaN(count) || count <= 0) return;

        const startStr = formData.start_date || getTodayLocalDate();
        const type = formData.schedule_type as ScheduleType;
        const n = formData.schedule_config?.n || 1;

        const endStr = calculateEndDate(startStr, count, type, n);

        setFormData({ ...formData, end_date: endStr });
        setOccurrencesHelper('');
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const amountValue = evaluateAmountExpression(amountInput);
        if (amountValue === null || amountValue <= 0) {
            alert("Invalid amount");
            return;
        }
        try {
            // Normalize tag casing and accents
            const currentTag = formData.tag || '';
            const normTag = normalizeForComparison(currentTag);
            const existingTag = allTags.find(t => normalizeForComparison(t) === normTag);
            const finalTag = existingTag || currentTag.trim();

            const payload = { ...formData, amount_cents: Math.round(amountValue * 100), tag: finalTag };
            if (editingId) {
                await updateRecurringRule(editingId, payload);
            } else {
                await insertRecurringRule(payload);
            }
            setShowForm(false);
            resetForm();
            load();

            // Changes are immediately reflected via virtualization
        } catch (err) {
            console.error(err);
            alert("Failed to save rule");
        }
    };

    const resetForm = () => {
        setEditingId(null);
        setFormData({
            direction: 'expense',
            currency_code: 'USD',
            payment_method: 'cash',
            schedule_type: 'monthly_day',
            schedule_config: { n: 1 },
            active: true,
            note: '',
            start_date: getTodayLocalDate(),
            end_date: null
        });
        setAmountInput('');
        setOccurrencesHelper('');
    };

    const handleEdit = (rule: RecurringRule) => {
        setEditingId(rule.id);
        setFormData(rule);
        setAmountInput((rule.amount_cents / 100).toString());
        setShowForm(true);
    };

    // Duplicate a rule as a fresh, ongoing rule (new id on save). Used to change payday
    // or cadence going forward without rewriting the original rule's history: duplicate,
    // set the new start date, then end-date the original.
    const handleDuplicate = (rule: RecurringRule) => {
        setEditingId(null);
        setFormData({
            direction: rule.direction,
            amount_cents: rule.amount_cents,
            currency_code: rule.currency_code,
            category: rule.category,
            tag: rule.tag,
            payment_method: rule.payment_method,
            credit_card_id: rule.credit_card_id,
            schedule_type: rule.schedule_type,
            schedule_config: rule.schedule_config,
            start_date: rule.start_date,
            end_date: null,
            active: true,
            note: rule.note,
            exception_dates: [],
        });
        setAmountInput((rule.amount_cents / 100).toString());
        setOccurrencesHelper('');
        setShowForm(true);
    };

    const handleDelete = async (id: string) => {
        if (!confirm("Deleting this rule will remove all future transactions. Past transactions will remain unchanged.\n\nContinue?")) return;
        try {
            await deleteRecurringRule(id);

            // Changes are immediately reflected via virtualization

            load();
        } catch (err) {
            console.error(err);
            alert("Failed to delete");
        }
    };


    const [showPast, setShowPast] = useState(false);

    // Filter & Sort
    const today = getTodayLocalDate();

    // A rule that has already started owns a history of virtual occurrences generated
    // from its start date; editing that start date would retroactively move/erase them.
    // So lock the start date once a rule is initiated and steer changes through Duplicate.
    // Key off the rule's *saved* start date, not the live form value: editing a native
    // date input fires intermediate onChange values (e.g. changing the month 08 -> 10
    // briefly passes through 01), so using formData here would disable the field mid-edit
    // the moment an in-progress value dips to/under today and trap the user.
    const editingStartDate = editingId ? rules.find(r => r.id === editingId)?.start_date : undefined;
    const startIsLocked = !!editingStartDate && editingStartDate <= today;

    // Helper to check if rule is "past" (inactive or ended)
    const isPast = (rule: RecurringRule) => {
        if (!rule.active) return true;
        if (rule.end_date && rule.end_date < today) return true;
        return false;
    };

    const activeRules = rules
        .filter(r => !isPast(r))
        .sort((a, b) => a.start_date.localeCompare(b.start_date));

    const pastRules = rules
        .filter(r => isPast(r))
        .sort((a, b) => a.start_date.localeCompare(b.start_date));


    return (
        <div className="p-4 md:p-6 max-w-4xl mx-auto space-y-6">
            <div className="flex items-center justify-between">
                <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">Recurring Rules</h1>
                        <div className="group relative">
                            <button className="p-1 text-zinc-400 hover:text-emerald-500 transition-colors">
                                <HelpCircle className="w-4 h-4" />
                            </button>
                            <div className="absolute left-0 top-full mt-2 w-72 p-4 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl shadow-xl z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200">
                                <h3 className="text-sm font-bold text-zinc-900 dark:text-white mb-2">How it works</h3>
                                <ul className="space-y-3">
                                    <li className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                                        <strong className="text-zinc-900 dark:text-zinc-200 block mb-0.5">Modifying a rule</strong>
                                        Amount, tag and note changes apply to every occurrence. Once a rule has started, its start date is locked so history isn't rewritten.
                                    </li>
                                    <li className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                                        <strong className="text-zinc-900 dark:text-zinc-200 block mb-0.5">Changing the day / cadence</strong>
                                        Duplicate the rule with the new start date, then set an End Date on the old one. History stays intact and the new schedule takes over.
                                    </li>
                                    <li className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                                        <strong className="text-zinc-900 dark:text-zinc-200 block mb-0.5">Ending a rule</strong>
                                        Occurrences stop after the End Date (that date is still included).
                                    </li>
                                    <li className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                                        <strong className="text-zinc-900 dark:text-zinc-200 block mb-0.5">Deleting a rule</strong>
                                        Future occurrences disappear. Past manual edits (overrides) are safely kept in history.
                                    </li>
                                </ul>
                            </div>
                        </div>
                    </div>
                    <p className="text-sm text-zinc-500 font-medium">Automate your financial tracking</p>
                </div>
                <div className="flex gap-2">
                    <button
                        onClick={() => { resetForm(); setShowForm(true); }}
                        className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg font-medium hover:bg-emerald-700 transition-colors"
                    >
                        <Plus className="w-4 h-4" /> New Rule
                    </button>
                </div>
            </div>

            {isLoading ? (
                <div className="flex justify-center p-12">
                    <Loader2 className="w-8 h-8 animate-spin text-emerald-500" />
                </div>
            ) : (
                <div className="space-y-8">
                    {/* Active Rules */}
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {activeRules.map(rule => (
                            <RuleCard
                                key={rule.id}
                                rule={rule}
                                onEdit={() => handleEdit(rule)}
                                onDuplicate={() => handleDuplicate(rule)}
                                onDelete={() => handleDelete(rule.id)}
                                creditCards={creditCards}
                            />
                        ))}
                        {activeRules.length === 0 && (
                            <div className="md:col-span-3 text-center p-12 text-gray-500 border-2 border-dashed border-gray-100 dark:border-zinc-800 rounded-xl">
                                <Plus className="w-8 h-8 mx-auto mb-3 text-gray-300" />
                                <p>No active recurring rules.</p>
                                <button onClick={() => setShowForm(true)} className="mt-4 text-emerald-600 font-medium hover:underline text-sm">Create your first rule</button>
                            </div>
                        )}
                    </div>

                    {/* Past Rules Toggle */}
                    {pastRules.length > 0 && (
                        <div className="space-y-4 pt-4 border-t border-dashed border-gray-200 dark:border-zinc-800">
                            <button
                                onClick={() => setShowPast(!showPast)}
                                className="flex items-center gap-2 text-sm font-medium text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
                            >
                                <div className={cn("p-1 rounded transition-transform duration-200", showPast && "rotate-90")}>
                                    <div className="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-b-[8px] border-b-current rotate-90" />
                                </div>
                                {showPast ? 'Hide' : 'Show'} {pastRules.length} Past Rules
                            </button>

                            {showPast && (
                                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 opacity-60 grayscale-[0.5] hover:grayscale-0 transition-all duration-300">
                                    {pastRules.map(rule => (
                                        <RuleCard
                                            key={rule.id}
                                            rule={rule}
                                            onEdit={() => handleEdit(rule)}
                                            onDuplicate={() => handleDuplicate(rule)}
                                            onDelete={() => handleDelete(rule.id)}
                                            creditCards={creditCards}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {showForm && (
                <FormSheet label={editingId ? 'Edit rule' : 'New recurring rule'}>
                    <form onSubmit={handleSubmit} className="px-4 pt-4 space-y-4 text-zinc-900 dark:text-zinc-100">
                        <div className="flex items-center justify-between gap-3">
                            <h2 className="text-xl font-bold tracking-tight">{editingId ? 'Edit Rule' : 'New Recurring Rule'}</h2>
                            <DirectionToggle
                                value={formData.direction ?? 'expense'}
                                onChange={direction => setFormData(prev => ({
                                    ...prev,
                                    direction,
                                    // A category belongs to one direction.
                                    category: CATEGORIES.some(c => c.name === prev.category && c.direction !== direction) ? '' : prev.category,
                                }))}
                            />
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                            <div className="col-span-2 relative">
                                <label className={labelClass}>Amount</label>
                                <AmountInput value={amountInput} onChange={setAmountInput} className={cn(fieldClass, 'text-xl font-bold')} />
                            </div>
                            <div>
                                <label className={labelClass} htmlFor="ruleCurrency">Currency</label>
                                <select
                                    id="ruleCurrency"
                                    value={formData.currency_code}
                                    onChange={e => setFormData({ ...formData, currency_code: e.target.value })}
                                    className={cn(fieldClass, 'text-lg')}
                                >
                                    {currencies.map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                                </select>
                            </div>
                        </div>

                        <CategoryPills
                            direction={formData.direction ?? 'expense'}
                            value={formData.category ?? ''}
                            onChange={category => setFormData(prev => ({ ...prev, category }))}
                        />

                        <TagField
                            value={formData.tag || ''}
                            onChange={tag => setFormData(prev => ({ ...prev, tag }))}
                            tags={allTags}
                            recentTags={recentTags}
                        />

                        <div className="space-y-2">
                            <span className={labelClass}>Paid with</span>
                            <ChoicePills
                                label="Payment method"
                                options={PAYMENT_METHODS.map(m => ({ value: m.value as PaymentMethod, label: m.label }))}
                                value={formData.payment_method ?? 'cash'}
                                onChange={payment_method => setFormData(prev => ({ ...prev, payment_method }))}
                            />
                            {formData.payment_method === 'card' && (
                                        <select
                                            aria-label="Card"
                                            value={formData.credit_card_id || ''}
                                            onChange={e => {
                                                const selectedCard = creditCards.find(c => c.id === e.target.value);
                                                if (selectedCard && !editingId) {
                                                    // Calculate next payment day
                                                    const today = new Date();
                                                    const tDay = today.getDate();
                                                    let targetMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);

                                                    if (tDay >= selectedCard.closing_day) {
                                                        targetMonth.setMonth(targetMonth.getMonth() + 1);
                                                    }

                                                    const nextPayment = new Date(targetMonth.getFullYear(), targetMonth.getMonth(), selectedCard.payment_day);
                                                    const nextPaymentStr = formatLocalDate(nextPayment);

                                                    setFormData({ ...formData, credit_card_id: e.target.value, start_date: nextPaymentStr });
                                                } else {
                                                    setFormData({ ...formData, credit_card_id: e.target.value });
                                                }
                                            }}
                                            className={fieldClass}
                                            required
                                        >
                                            <option value="" disabled>Select card</option>
                                            {creditCards.filter(c => c.enabled || c.id === formData.credit_card_id).map(c => <option key={c.id} value={c.id}>{c.name} {!c.enabled && '(Disabled)'}</option>)}
                                        </select>
                            )}
                        </div>

                        <div>
                            <span className={labelClass}>Note (optional)</span>
                            <textarea
                                aria-label="Note"
                                value={formData.note || ''}
                                onChange={e => setFormData({ ...formData, note: e.target.value })}
                                placeholder="Add extra details..."
                                rows={2}
                                className={cn(fieldClass, 'resize-none')}
                            />
                        </div>

                        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-700 p-3.5 space-y-4">
                                <div className="grid grid-cols-2 gap-2">
                                    <div>
                                        <label className={labelClass}>Start Date</label>
                                        <input
                                            type="date"
                                            value={formData.start_date || ''}
                                            onChange={e => setFormData({ ...formData, start_date: e.target.value })}
                                            disabled={startIsLocked}
                                            className={fieldClass}
                                            required
                                        />
                                    </div>
                                    <div>
                                        <label className={labelClass}>End Date (Optional)</label>
                                        <input
                                            type="date"
                                            value={formData.end_date || ''}
                                            onChange={e => setFormData({ ...formData, end_date: e.target.value || null })}
                                            min={formData.start_date || undefined}
                                            className={fieldClass}
                                        />
                                    </div>
                                </div>

                                {startIsLocked && (
                                    <p className="text-xs leading-snug text-amber-600 dark:text-amber-400">
                                        This rule has already started, so its start date is locked — changing it would move or erase past occurrences. To shift the day going forward, <span className="font-semibold">Duplicate</span> the rule with a new start date, then set an End Date here to stop the old one.
                                    </p>
                                )}
                                {formData.end_date && (
                                    <p className="text-xs leading-snug text-gray-400">
                                        The last occurrence is on or before this date.
                                    </p>
                                )}

                                <div className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        value={occurrencesHelper}
                                        onChange={e => setOccurrencesHelper(e.target.value)}
                                        placeholder="N times"
                                        className={cn(fieldClass, 'w-28')}
                                    />
                                    <button
                                        type="button"
                                        onClick={handleCalculateEndDate}
                                        className="text-xs text-emerald-600 font-bold hover:bg-emerald-50 dark:hover:bg-emerald-900/20 px-2 py-1 rounded transition-colors"
                                    >
                                        Calculate End Date
                                    </button>
                                </div>

                                <div>
                                    <label className={labelClass}>Frequency</label>
                                    <select
                                        value={formData.schedule_type}
                                        onChange={e => setFormData({
                                            ...formData,
                                            schedule_type: e.target.value as any,
                                            schedule_config: { n: formData.schedule_config?.n || 1 }
                                        })}
                                        className={fieldClass}
                                    >
                                        {SCHEDULE_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                                    </select>
                                </div>

                                {(formData.schedule_type === 'every_n_days' || formData.schedule_type === 'every_n_months') && (
                                    <div>
                                        <label className={labelClass}>
                                            {formData.schedule_type === 'every_n_days' ? 'Every N Days' : 'Every N Months'}
                                        </label>
                                        <input
                                            type="number"
                                            min="1"
                                            value={formData.schedule_config?.n || 1}
                                            onChange={e => setFormData({
                                                ...formData,
                                                schedule_config: { ...formData.schedule_config, n: parseInt(e.target.value) || 1 }
                                            })}
                                            className={fieldClass}
                                            required
                                        />
                                    </div>
                                )}
                        </div>

                        <SaveBar
                            verb="Save"
                            category={formData.category ?? ''}
                            tag={formData.tag ?? ''}
                            ready={!!formData.category && !!formData.tag?.trim()}
                            loading={false}
                            onCancel={() => setShowForm(false)}
                            className="!mt-0"
                        />
                    </form>
                </FormSheet>
            )}
        </div>
    );
}

function RuleCard({ rule, onEdit, onDuplicate, onDelete, creditCards }: { rule: RecurringRule, onEdit: () => void, onDuplicate: () => void, onDelete: () => void, creditCards: CreditCard[] }) {
    return (
        <div className={cn(
            "bg-white dark:bg-zinc-900 p-5 rounded-xl border border-gray-100 dark:border-zinc-800 shadow-sm relative transition-all",
            (!rule.active || (rule.end_date && rule.end_date < getTodayLocalDate())) && "opacity-60 bg-gray-50 dark:bg-zinc-950"
        )}>
            <div className="flex justify-between items-start mb-3">
                <div className="space-y-1">
                    <h3 className="font-bold text-lg leading-tight">{rule.tag}</h3>
                    <p className="text-xs font-medium text-gray-400 uppercase tracking-wider">{rule.category}</p>
                </div>
                <div className="flex gap-1 ml-2">
                    <button onClick={onEdit} className="p-1.5 text-gray-400 hover:text-zinc-600 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors" title="Edit">
                        <Edit2 className="w-4 h-4" />
                    </button>
                    <button onClick={onDuplicate} className="p-1.5 text-gray-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-lg transition-colors" title="Duplicate rule">
                        <Copy className="w-4 h-4" />
                    </button>
                    <button onClick={onDelete} className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors" title="Delete Rule">
                        <Trash2 className="w-4 h-4" />
                    </button>
                </div>
            </div>

            <div className="space-y-2">
                <div className="flex items-baseline gap-2">
                    <span className={cn(
                        "text-lg font-bold font-mono",
                        rule.direction === 'income' ? "text-sky-600" : "text-red-600"
                    )}>
                        {rule.direction === 'income' ? '+' : '-'}{rule.currency_code} {(rule.amount_cents / 100).toFixed(2)}
                    </span>
                </div>

                {rule.note && (
                    <div className="flex items-start gap-1.5 text-xs text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-zinc-800/50 p-2 rounded-lg italic">
                        <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <span className="line-clamp-2">{rule.note}</span>
                    </div>
                )}

                <div className="text-[10px] text-gray-400 pt-2 border-t dark:border-zinc-800 flex flex-col gap-1">
                    <div className="flex justify-between">
                        <span>
                            {rule.schedule_type === 'monthly_day' ? 'Monthly' : rule.schedule_type.replace(/_/g, ' ')}
                        </span>
                        <span className="capitalize">
                            {rule.payment_method === 'card'
                                ? (creditCards.find(c => c.id === rule.credit_card_id)?.name || 'Card')
                                : 'Cash'}
                        </span>
                    </div>
                    <div className="flex justify-between italic">
                        <span>Start: {rule.start_date}</span>
                        {rule.end_date && <span>End: {rule.end_date}</span>}
                    </div>
                </div>
            </div>
        </div>
    );
}
