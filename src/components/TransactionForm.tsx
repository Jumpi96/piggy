import { useState, useEffect, useMemo } from 'react';
import { CATEGORIES, PAYMENT_METHODS } from '../lib/constants';
import {
    fetchCurrencies,
    fetchCreditCards,
    insertTransaction,
    updateTransaction,
    fetchExchangeRate,
    fetchDistinctTags, fetchRecentTags, fetchSuggestionHistory,
    insertRecurringRule, updateRecurringRule, fetchRecurringRule, migrateFutureTransactions,
    confirmImportEntry, confirmImportEntryAsInstallments, upsertParameter,
    fetchBalanceEntriesForTransactions, insertBalanceEntry, updateBalanceEntryAmount, deleteBalanceEntry, detachBalanceEntry,
    type TransactionInput
} from '../lib/api';
import {
    DEFAULT_IMPORT_SETTINGS, IMPORT_KIND_LABELS, IMPORT_SETTINGS_KEY, IMPORT_SOURCE_LABELS, entryInstallments, entryToDraft, installmentAmountCents,
    installmentEndDate, installmentNote, matchCardRule,
} from '../lib/imports';
import { calculateCreditCardEffectiveDate, getPeriodForDate, getTodayLocalDate, parseLocalDate, formatLocalDate, shouldDeriveCardEffectiveDate } from '../lib/dates';
import type { BalanceEntry, Currency, CreditCard, Direction, ImportEntry, ImportSettings, PaymentMethod, Transaction } from '../types';
import { useNavigate } from 'react-router-dom';
import { cn, normalizeForComparison } from '../lib/utils';
import { sortCreditCards } from '../lib/creditCards';
import { exceptionDatesFrom } from '../lib/recurringUtils';
import { merchantName, suggestCategoryTag, type SuggestionHistoryItem, type SuggestionQuery } from '../lib/suggestions';
import { CategoryPills } from './CategoryPills';
import { ChoicePills } from './ChoicePills';
import { DirectionToggle } from './DirectionToggle';
import { SaveBar } from './SaveBar';
import { SuggestionButtons } from './SuggestionButtons';
import { TagField } from './TagField';
import { fieldClass, labelClass, noticeClass } from './formStyles';
import { AmountInput } from './AmountInput';
import { evaluateAmountExpression } from '../lib/amountExpression';
import { signedBalanceCents } from '../lib/balance';

type LinkedBalanceAction = 'keep' | 'detach' | 'remove';
type ImportRow = 'amount' | 'date' | 'pay' | 'note';

/** "November" for the financial period a YYYY-MM-DD date falls in (see month_start_day). */
function monthLabel(dateStr: string): string {
    const [year, month] = getPeriodForDate(dateStr).split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleString('en-US', { month: 'long' });
}

/** "21,818.60" */
function formatMoney(value: number): string {
    return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const shortDateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** "Nov 3, 2026" for a YYYY-MM-DD date. */
function formatShortDate(dateStr: string): string {
    return shortDateFormat.format(parseLocalDate(dateStr));
}

export function TransactionForm({ initialData, onSuccess, onCancel, mode = 'edit', defaultCardId, importEntry, importSettings }: {
    initialData?: Transaction,
    onSuccess?: () => void,
    onCancel?: () => void,
    mode?: 'edit' | 'clone',
    defaultCardId?: string,
    // Confirming an Inbox entry: prefill from it, save as a new transaction and mark it confirmed.
    importEntry?: ImportEntry,
    importSettings?: ImportSettings,
}) {
    const navigate = useNavigate();
    const [importDraft] = useState(() =>
        importEntry ? entryToDraft(importEntry, importSettings ?? DEFAULT_IMPORT_SETTINGS) : null
    );
    const [rememberCard, setRememberCard] = useState(false);
    // Bought in cuotas: saved as a monthly recurring rule, one occurrence per cuota, unless
    // the user switches it off to book the whole amount at once.
    const cuotas = entryInstallments(importEntry);
    const [asInstallments, setAsInstallments] = useState(cuotas != null);
    const [installmentDraft] = useState(() =>
        cuotas != null && importEntry?.amount_cents != null
            ? {
                amount: (installmentAmountCents(importEntry.amount_cents, cuotas) / 100).toString(),
                note: installmentNote(importEntry.description, importEntry.amount_cents, cuotas),
            }
            : null
    );
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Reference Data
    const [currencies, setCurrencies] = useState<Currency[]>([]);
    const [creditCards, setCreditCards] = useState<CreditCard[]>([]);
    const [allTags, setAllTags] = useState<string[]>([]);

    // Form State
    const [direction, setDirection] = useState<Direction>(initialData?.direction || importDraft?.direction || 'expense');
    const [amount, setAmount] = useState(initialData ? (initialData.amount_cents / 100).toString() : installmentDraft?.amount ?? importDraft?.amount ?? '');
    const [currencyCode, setCurrencyCode] = useState(initialData?.currency_code || importDraft?.currency_code || 'USD');
    const [date, setDate] = useState(initialData?.date || importDraft?.date || getTodayLocalDate());
    const [category, setCategory] = useState(initialData?.category || '');
    const [tag, setTag] = useState(initialData?.tag || '');
    // When opening a fresh form from the Credit Report (no initialData), preselect
    // the card the user is currently reviewing so a new item lands on that card.
    // Cuotas are always on a credit card: with no card rule for the entry, start on 'card'
    // with no card picked, so it has to be chosen rather than silently saved as cash.
    const [method, setMethod] = useState<PaymentMethod>(initialData?.payment_method || (cuotas != null ? 'card' : importDraft?.payment_method) || (!initialData && defaultCardId ? 'card' : 'cash'));
    const [cardId, setCardId] = useState(initialData?.credit_card_id || importDraft?.credit_card_id || (!initialData ? defaultCardId ?? '' : ''));
    // Balance: put (part of) this transaction into the month's balance ledger. The amount
    // follows the transaction's until it's edited by hand.
    const [balanceOn, setBalanceOn] = useState(false);
    const [balanceAmount, setBalanceAmount] = useState(amount);
    const [balanceAmountEdited, setBalanceAmountEdited] = useState(false);
    // How to balance a card purchase whose charge lands in a later month:
    // - 'card': this month's day-to-day spending put on the card. The purchase month keeps
    //   money it should have spent, so it gets the opposite entry (−20 for 20 of food).
    // - 'unexpected': outside the budget, balanced when the charge lands (like cash, later).
    const [balanceKind, setBalanceKind] = useState<'card' | 'unexpected'>('card');
    // Entries already made from this transaction (editing only). They don't follow the
    // transaction, so each is kept (amount editable), detached or removed on save.
    const [linkedEntries, setLinkedEntries] = useState<BalanceEntry[]>([]);
    const [linkedActions, setLinkedActions] = useState<Record<string, LinkedBalanceAction>>({});
    const [linkedAmounts, setLinkedAmounts] = useState<Record<string, string>>({});
    const [note, setNote] = useState(initialData?.note || installmentDraft?.note || importDraft?.note || '');
    const [editType, setEditType] = useState<'this' | 'future' | null>(null);

    const [recentTags, setRecentTags] = useState<string[]>([]);
    const [history, setHistory] = useState<SuggestionHistoryItem[]>([]);
    // Import mode: Amount, Date, Paid with and Note are rows that open on tap. Whatever the
    // import couldn't fill starts open.
    const [openRows, setOpenRows] = useState<Record<ImportRow, boolean>>(() => ({
        amount: !!importDraft && !importDraft.amount,
        date: !!importDraft && !importDraft.date,
        pay: cuotas != null && !importDraft?.credit_card_id,
        note: false,
    }));

    useEffect(() => {
        async function loadData() {
            try {
                const [curData, cardData, tagData, recentData] = await Promise.all([
                    fetchCurrencies(),
                    fetchCreditCards(true),
                    fetchDistinctTags(),
                    fetchRecentTags()
                ]);
                const sortedCurrencies = curData.sort((a, b) => a.code.localeCompare(b.code));
                setCurrencies(sortedCurrencies);

                if (!initialData && !importDraft?.currency_code && sortedCurrencies.length > 0) {
                    setCurrencyCode(sortedCurrencies[0].code);
                }
                setCreditCards(sortCreditCards(cardData));
                setAllTags(tagData);
                setRecentTags(recentData);
            } catch (err) {
                console.error("Failed to load reference data", err);
                setError("Failed to load currencies or cards. Check console.");
            }
        }
        loadData();
    }, [initialData, importDraft]);

    useEffect(() => {
        if (!balanceAmountEdited) setBalanceAmount(amount);
    }, [amount, balanceAmountEdited]);

    useEffect(() => {
        if (!initialData || mode === 'clone' || initialData.id.startsWith('virtual-')) return;
        fetchBalanceEntriesForTransactions([initialData.id])
            .then(entries => {
                setLinkedEntries(entries);
                setLinkedAmounts(Object.fromEntries(entries.map(e => [e.id, (Math.abs(e.amount_cents) / 100).toString()])));
            })
            .catch(err => console.error('Failed to load balance entries', err));
    }, [initialData, mode]);

    useEffect(() => {
        if (!importEntry) return;
        fetchSuggestionHistory(importEntry.id)
            .then(setHistory)
            .catch(err => console.error('Failed to load suggestion history', err));
    }, [importEntry]);

    // What suggestions are computed for: the imported movement, in the chosen direction.
    const suggestionQuery = useMemo<SuggestionQuery | null>(() => importEntry ? {
        description: importEntry.description,
        kind: importEntry.kind,
        direction,
        amount_cents: importEntry.amount_cents,
        currency_code: importEntry.currency_code,
        date: importEntry.date ?? getTodayLocalDate(),
    } : null, [importEntry, direction]);
    const suggestions = useMemo(
        () => suggestionQuery ? suggestCategoryTag(suggestionQuery, history) : [],
        [suggestionQuery, history]
    );

    // The date the transaction is stored under: the card's payment date for a new/raw card
    // purchase, the entered date otherwise.
    const computeEffectiveDate = (): Date => {
        let effectiveDate = parseLocalDate(date);
        if (method === 'card') {
            const card = creditCards.find(c => c.id === cardId);
            if (!card) throw new Error("Selected card not found");
            const shouldDerive = shouldDeriveCardEffectiveDate({
                isNew: !initialData,
                enteredDate: date,
                storedDate: initialData?.date,
                storedMethod: initialData?.payment_method,
                storedCardId: initialData?.credit_card_id,
                cardId,
            });
            if (shouldDerive) {
                effectiveDate = calculateCreditCardEffectiveDate(effectiveDate, card.closing_day, card.payment_day);
            }
        }
        return effectiveDate;
    };

    // The date the card statement pays this purchase on, when it falls in a later financial
    // period than the purchase (periods, not calendar months: see month_start_day).
    let paymentMonthDate: string | null = null;
    if (method === 'card' && cardId && creditCards.length > 0) {
        try {
            const eff = formatLocalDate(computeEffectiveDate());
            if (getPeriodForDate(eff) !== getPeriodForDate(date)) paymentMonthDate = eff;
        } catch { /* card not loaded yet */ }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setIsLoading(true);

        try {
            // Evaluate any pending calculator expression (e.g. "100+20") so it isn't truncated
            const amountValue = evaluateAmountExpression(amount);
            if (amountValue === null || amountValue <= 0) throw new Error("Invalid amount");
            if (!category) throw new Error("Category is required");
            if (!tag) throw new Error("Tag is required");
            if (method === 'card' && !cardId) throw new Error("Credit card is required");
            if (!date) throw new Error("Date is required");
            if (asInstallments && cuotas != null && method !== 'card') {
                throw new Error("Cuotas are paid with a credit card: pick the card, or switch cuotas off");
            }
            const balanceValue = showBalance && balanceOn ? evaluateAmountExpression(balanceAmount) : null;
            if (showBalance && balanceOn && (balanceValue === null || balanceValue <= 0)) throw new Error("Invalid balance amount");
            const linkedValues: Record<string, number> = {};
            for (const entry of linkedEntries) {
                if ((linkedActions[entry.id] ?? 'keep') !== 'keep') continue;
                const value = evaluateAmountExpression(linkedAmounts[entry.id] ?? '');
                if (value === null || value <= 0) throw new Error("Invalid balance amount");
                linkedValues[entry.id] = value;
            }

            // Normalize tag: if it matches an existing tag case-and-accent-insensitively, use that casing
            const normTag = normalizeForComparison(tag);
            const existingTag = allTags.find(t => normalizeForComparison(t) === normTag);
            const finalTag = existingTag || tag.trim();

            const amountCents = Math.round(amountValue * 100);

            // Effective Date Logic
            // Only derive the card effective date from a genuinely new/raw purchase date.
            // Re-applying it to an already-shifted stored date is non-idempotent and would
            // silently push the transaction one month forward on every edit (see
            // shouldDeriveCardEffectiveDate).
            const effectiveDate = computeEffectiveDate();
            const dateStr = formatLocalDate(effectiveDate);

            // Exchange Rate
            const exchangeRateId = await fetchExchangeRate(currencyCode, dateStr);

            const transactionMeta = {
                direction,
                amount_cents: amountCents,
                currency_code: currencyCode,
                date: dateStr,
                category,
                tag: finalTag,
                payment_method: method,
                credit_card_id: method === 'card' ? cardId : null,
                exchange_rate_id: exchangeRateId,
                note: note || null
            };

            // The transaction a new balance entry links to (none when saving a rule).
            let savedId: string | null = null;

            if (importEntry) {
                if (asInstallments && cuotas != null) {
                    // dateStr is the first cuota: the card's payment date for the purchase.
                    await confirmImportEntryAsInstallments(importEntry.id, {
                        direction,
                        amount_cents: amountCents,
                        currency_code: currencyCode,
                        category,
                        tag: finalTag,
                        payment_method: method,
                        credit_card_id: method === 'card' ? cardId : null,
                        schedule_type: 'monthly_day',
                        schedule_config: { n: 1 },
                        start_date: dateStr,
                        end_date: installmentEndDate(dateStr, cuotas),
                        note: note || null,
                    });
                } else {
                    savedId = (await confirmImportEntry(importEntry.id, { ...transactionMeta, recurring_rule_id: null })).id;
                }
                if (canRememberCard && rememberCard) {
                    const settings = importSettings ?? DEFAULT_IMPORT_SETTINGS;
                    await upsertParameter(IMPORT_SETTINGS_KEY, {
                        ...settings,
                        card_rules: [
                            ...settings.card_rules,
                            { text: importEntry.account_ref ?? '', field: 'account_ref', credit_card_id: cardId },
                        ],
                    });
                }
            } else if (mode === 'clone') {
                savedId = (await insertTransaction({ ...transactionMeta, recurring_rule_id: null })).id;
            } else if (initialData?.recurring_rule_id) {
                if (editType === 'this' || !editType) {
                    // Edit this instance: save as physical with original_date
                    const tx: TransactionInput = {
                        ...transactionMeta,
                        recurring_rule_id: initialData.recurring_rule_id,
                        original_date: initialData.original_date || initialData.date,
                    };
                    if (initialData.id.startsWith('virtual-')) {
                        savedId = (await insertTransaction(tx)).id;
                    } else {
                        savedId = (await updateTransaction(initialData.id, tx)).id;
                    }
                } else {
                    // Edit future ones: split rule
                    const rule = await fetchRecurringRule(initialData.recurring_rule_id);
                    const occurrenceDate = parseLocalDate(initialData.original_date || initialData.date);
                    const dayBefore = new Date(occurrenceDate);
                    dayBefore.setDate(dayBefore.getDate() - 1);

                    // 1. Update existing rule to end before this occurrence
                    await updateRecurringRule(rule.id, { end_date: formatLocalDate(dayBefore) });

                    // 2. Create new rule
                    const newRuleId = crypto.randomUUID();
                    await insertRecurringRule({
                        ...rule,
                        id: newRuleId,
                        start_date: dateStr,
                        direction: transactionMeta.direction,
                        amount_cents: transactionMeta.amount_cents,
                        currency_code: transactionMeta.currency_code,
                        category: transactionMeta.category,
                        tag: transactionMeta.tag,
                        payment_method: transactionMeta.payment_method,
                        credit_card_id: transactionMeta.credit_card_id || undefined,
                        note: transactionMeta.note,
                        created_at: undefined, // Exclude created_at from the new rule
                        // Carry over the occurrences already skipped from the split onwards
                        exception_dates: exceptionDatesFrom(rule.exception_dates, formatLocalDate(occurrenceDate))
                    } as any); // Cast to any to allow partial type match

                    // Migrate future physical transactions to the new rule
                    await migrateFutureTransactions(rule.id, newRuleId, dateStr);
                }
            } else if (initialData) {
                savedId = (await updateTransaction(initialData.id, { ...transactionMeta, recurring_rule_id: null })).id;
            } else {
                savedId = (await insertTransaction({ ...transactionMeta, recurring_rule_id: null })).id;
            }

            for (const entry of linkedEntries) {
                const action = linkedActions[entry.id] ?? 'keep';
                if (action === 'remove') {
                    await deleteBalanceEntry(entry.id);
                } else if (action === 'detach') {
                    await detachBalanceEntry(entry.id);
                } else {
                    const cents = Math.round(linkedValues[entry.id] * 100);
                    if (cents !== Math.abs(entry.amount_cents)) {
                        await updateBalanceEntryAmount(entry.id, Math.sign(entry.amount_cents || 1) * cents);
                    }
                }
            }

            if (balanceValue !== null && savedId) {
                // A card purchase of this month's spending: the opposite entry, in the purchase's
                // month (the month that has the money left over), not the card's payment month.
                const paidByCard = paymentMonthDate !== null && balanceKind === 'card';
                const signed = signedBalanceCents(direction, Math.round(balanceValue * 100));
                await insertBalanceEntry({
                    date: paidByCard ? date : dateStr,
                    amount_cents: paidByCard ? -signed : signed,
                    currency_code: currencyCode,
                    // Valued at the rate of its own date, like a manual ledger entry.
                    exchange_rate_id: paidByCard ? await fetchExchangeRate(currencyCode, date) : exchangeRateId,
                    transaction_id: savedId,
                });
            }

            if (onSuccess) {
                onSuccess();
            } else {
                navigate('/transactions');
            }
        } catch (err: any) {
            setError(err.message || "Failed to create transaction");
        } finally {
            setIsLoading(false);
        }
    };

    // A balance entry links to one saved transaction, so not when saving a rule
    // (cuotas, or "all future ones").
    const savesRule = (asInstallments && cuotas != null) ||
        (mode !== 'clone' && !!initialData?.recurring_rule_id && editType === 'future');
    const showBalance = !savesRule;

    // Switching cuotas on/off swaps the amount (per cuota vs total) and the default note, but
    // keeps a note the user already edited.
    const toggleInstallments = (on: boolean) => {
        setAsInstallments(on);
        if (!installmentDraft || !importDraft) return;
        setAmount(on ? installmentDraft.amount : importDraft.amount);
        setNote(current => {
            if (on && current === importDraft.note) return installmentDraft.note;
            if (!on && current === installmentDraft.note) return importDraft.note;
            return current;
        });
    };

    // First and last cuota, as they will be saved: the first one on the card's payment date.
    const installmentPreview = (() => {
        if (!asInstallments || cuotas == null || !date) return null;
        let first = parseLocalDate(date);
        if (method === 'card') {
            const card = creditCards.find(c => c.id === cardId);
            if (!card) return null;
            first = calculateCreditCardEffectiveDate(first, card.closing_day, card.payment_day);
        }
        const start = formatLocalDate(first);
        return { start, end: installmentEndDate(start, cuotas) };
    })();

    // Offer to remember a hand-picked card for this entry's card reference, unless a rule
    // already maps it to the chosen card.
    const canRememberCard = !!importEntry?.account_ref && method === 'card' && !!cardId &&
        matchCardRule(importEntry, (importSettings ?? DEFAULT_IMPORT_SETTINGS).card_rules)?.credit_card_id !== cardId;

    const categoryFits = !!category && (
        CATEGORIES.some(c => c.name === category && c.direction === direction) ||
        !CATEGORIES.some(c => c.name === category)
    );
    const changeDirection = (next: Direction) => {
        setDirection(next);
        // A category belongs to one direction.
        if (CATEGORIES.some(c => c.name === category && c.direction !== next)) setCategory('');
    };

    const amountLabel = asInstallments && cuotas != null ? 'Amount per cuota' : 'Amount';
    const cardName = creditCards.find(c => c.id === cardId)?.name;

    const amountFields = (
        <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 relative">
                <label className={labelClass}>{amountLabel}</label>
                <AmountInput value={amount} onChange={setAmount} className={cn(fieldClass, 'text-xl font-bold')} />
            </div>
            <div>
                <label className={labelClass} htmlFor="currency">Currency</label>
                <select id="currency" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)} className={cn(fieldClass, 'text-lg')}>
                    {currencies.map(c => (
                        <option key={c.code} value={c.code}>{c.code}</option>
                    ))}
                </select>
            </div>
        </div>
    );

    const dateInput = (
        <input
            type="date"
            aria-label="Date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={fieldClass}
            required
        />
    );

    const noteInput = (
        <textarea
            aria-label="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add extra details..."
            rows={2}
            className={cn(fieldClass, 'resize-none')}
        />
    );

    const paymentFields = (
        <div className="space-y-2">
            <ChoicePills
                label="Payment method"
                options={PAYMENT_METHODS.map(m => ({ value: m.value as PaymentMethod, label: m.label }))}
                value={method}
                onChange={setMethod}
            />
            {method === 'card' && (
                <select
                    aria-label="Card"
                    value={cardId}
                    onChange={(e) => setCardId(e.target.value)}
                    className={fieldClass}
                    required
                >
                    <option value="" disabled>Select card</option>
                    {creditCards.filter(c => c.enabled || c.id === cardId).map(c => (
                        <option key={c.id} value={c.id}>{c.name} {!c.enabled && '(Disabled)'}</option>
                    ))}
                </select>
            )}
        </div>
    );

    const rememberCardField = canRememberCard && (
                <div className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-zinc-800 transition-colors">
                    <input
                        type="checkbox"
                        id="rememberCard"
                        checked={rememberCard}
                        onChange={(e) => setRememberCard(e.target.checked)}
                        className="w-5 h-5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    />
                    <label htmlFor="rememberCard" className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer select-none">
                        Always use this card for <span className="font-mono text-xs">{importEntry?.account_ref}</span>
                    </label>
                </div>
            );

    const importRow = (row: ImportRow, label: string, value: React.ReactNode, editor: React.ReactNode) => (
        <div>
            <button
                type="button"
                aria-expanded={openRows[row]}
                onClick={() => setOpenRows(prev => ({ ...prev, [row]: !prev[row] }))}
                className="flex w-full min-h-13 items-center justify-between gap-3 px-3.5 py-3 text-left"
            >
                <span className="text-sm text-zinc-500 dark:text-zinc-400">{label}</span>
                <span className="min-w-0 text-right text-[15px] font-semibold">{value}</span>
            </button>
            {openRows[row] && <div className="px-3.5 pb-3">{editor}</div>}
        </div>
    );

    const importAmount = importEntry?.amount_cents;
    // The card the import's card rule matched, if any.
    const ruleCardName = creditCards.find(c => c.id === importDraft?.credit_card_id)?.name;
    const pillClass = 'rounded-full bg-zinc-100 dark:bg-zinc-800 px-2.5 py-0.5 text-[13px] font-medium text-zinc-500 dark:text-zinc-400';

    return (
        <form
            onSubmit={handleSubmit}
            className={cn(
                'mx-auto max-w-lg px-4 pt-4 space-y-4 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100',
                !importEntry && 'rounded-2xl border border-zinc-100 dark:border-zinc-800 shadow-lg'
            )}
        >
            {importEntry ? (
                <header className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <h2 className="text-xl font-bold leading-tight tracking-tight wrap-anywhere">
                                {merchantName(importEntry.description) || IMPORT_KIND_LABELS[importEntry.kind]}
                            </h2>
                            <p className="font-mono text-[13px] text-zinc-500 dark:text-zinc-400 wrap-anywhere">
                                {importEntry.description || IMPORT_KIND_LABELS[importEntry.kind]}
                            </p>
                        </div>
                        <div className="shrink-0 text-right">
                            <p className={cn('whitespace-nowrap text-[22px] font-extrabold', direction === 'income' ? 'text-sky-600 dark:text-sky-400' : 'text-red-600 dark:text-red-400')}>
                                {importAmount == null
                                    ? '—'
                                    : `${direction === 'income' ? '+' : '−'}${importEntry.currency_code ?? ''} ${formatMoney(importAmount / 100)}`}
                            </p>
                            <p className="text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
                                {importEntry.date ? formatShortDate(importEntry.date) : 'No date'}
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className={pillClass}>{IMPORT_SOURCE_LABELS[importEntry.source]}</span>
                        {ruleCardName && (
                            <span className={cn(pillClass, 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400')}>{ruleCardName}</span>
                        )}
                        <DirectionToggle value={direction} onChange={changeDirection} />
                    </div>
                </header>
            ) : (
                <div className="flex justify-end">
                    <DirectionToggle value={direction} onChange={changeDirection} />
                </div>
            )}

            {/* Imported entry bought in cuotas */}
            {cuotas != null && (
                <div className={cn(noticeClass, 'space-y-1')}>
                    <label className="flex items-center gap-2 font-medium cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={asInstallments}
                            onChange={(e) => toggleInstallments(e.target.checked)}
                            className="w-4 h-4 accent-amber-600"
                        />
                        Pay in {cuotas} cuotas
                    </label>
                    <p className="text-xs">
                        {!asInstallments
                            ? <>Bought in {cuotas} cuotas. Switch this on to save one monthly recurring item per cuota.</>
                            : installmentPreview
                                ? <>Saved as a monthly recurring item: {cuotas} cuotas from {formatShortDate(installmentPreview.start)} to {formatShortDate(installmentPreview.end)}.</>
                                : <>Saved as a monthly recurring item, one per cuota. Pick the credit card to see when they fall.</>}
                    </p>
                </div>
            )}

            {/* Recurring Edit Choice */}
            {mode !== 'clone' && initialData?.recurring_rule_id && (
                <div className={cn(noticeClass, 'space-y-3')}>
                    <p className="font-medium">This is a recurring transaction. How do you want to save changes?</p>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={() => setEditType('this')}
                            className={cn(
                                "flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-all border",
                                editType === 'this' || !editType
                                    ? "bg-amber-100 dark:bg-amber-900/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100"
                                    : "bg-white dark:bg-zinc-800 border-gray-100 dark:border-zinc-700 text-gray-500"
                            )}
                        >
                            Just this one
                        </button>
                        <button
                            type="button"
                            onClick={() => setEditType('future')}
                            className={cn(
                                "flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-all border",
                                editType === 'future'
                                    ? "bg-amber-100 dark:bg-amber-900/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100"
                                    : "bg-white dark:bg-zinc-800 border-gray-100 dark:border-zinc-700 text-gray-500"
                            )}
                        >
                            All future ones
                        </button>
                    </div>
                </div>
            )}

            {!importEntry && (
                <>
                    {amountFields}
                    <div>
                        <span className={labelClass}>Date</span>
                        {dateInput}
                    </div>
                </>
            )}

            {suggestionQuery && (
                <SuggestionButtons
                    suggestions={suggestions}
                    query={suggestionQuery}
                    category={category}
                    tag={tag}
                    onPick={(s) => {
                        setCategory(s.category);
                        setTag(s.tag);
                    }}
                />
            )}

            <CategoryPills direction={direction} value={category} onChange={setCategory} />

            <TagField value={tag} onChange={setTag} tags={allTags} recentTags={recentTags} />

            {importEntry ? (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-700 rounded-2xl border border-zinc-200 dark:border-zinc-700">
                    {importRow('amount', amountLabel, !amount ? 'Not set' : `${currencyCode} ${Number.isFinite(Number(amount)) ? formatMoney(Number(amount)) : amount}`, amountFields)}
                    {importRow('date', 'Date', date ? formatShortDate(date) : 'Not set', dateInput)}
                    {importRow('pay', 'Paid with', (
                        <>
                            {PAYMENT_METHODS.find(m => m.value === method)?.label}
                            <span className="block text-[13px] font-normal text-zinc-500 dark:text-zinc-400">
                                {method === 'card' ? cardName ?? 'Pick a card' : IMPORT_SOURCE_LABELS[importEntry.source]}
                            </span>
                        </>
                    ), paymentFields)}
                    {importRow('note', 'Note', <span className="line-clamp-1 wrap-anywhere">{note || 'None'}</span>, noteInput)}
                </div>
            ) : (
                <>
                    <div>
                        <span className={labelClass}>Paid with</span>
                        {paymentFields}
                    </div>
                    <div>
                        <span className={labelClass}>Note (optional)</span>
                        {noteInput}
                    </div>
                </>
            )}

            {rememberCardField}

            {/* Balance */}
            {showBalance && (
                <div className="p-3 rounded-2xl border border-zinc-200 dark:border-zinc-700 space-y-3">
                    {linkedEntries.map(entry => {
                        const action = linkedActions[entry.id] ?? 'keep';
                        return (
                            <div key={entry.id} className="space-y-2">
                                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                                    In this month's balance: {entry.amount_cents >= 0 ? '+' : '−'}{entry.currency_code} {(Math.abs(entry.amount_cents) / 100).toLocaleString('en-US')}
                                </p>
                                <div className="flex bg-gray-100 dark:bg-zinc-800 p-1 rounded-lg">
                                    {(['keep', 'detach', 'remove'] as const).map(a => (
                                        <button
                                            key={a}
                                            type="button"
                                            onClick={() => setLinkedActions(prev => ({ ...prev, [entry.id]: a }))}
                                            className={cn(
                                                "flex-1 py-1.5 rounded-md text-xs font-semibold transition-all",
                                                action === a
                                                    ? "bg-white dark:bg-zinc-700 text-gray-900 dark:text-white shadow-sm"
                                                    : "text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
                                            )}
                                        >
                                            {a === 'keep' ? 'Keep' : a === 'detach' ? 'Detach' : 'Remove'}
                                        </button>
                                    ))}
                                </div>
                                {action === 'keep' && (
                                    <div className="relative flex items-center gap-2">
                                        <AmountInput
                                            value={linkedAmounts[entry.id] ?? ''}
                                            onChange={v => setLinkedAmounts(prev => ({ ...prev, [entry.id]: v }))}
                                            className="flex-1 min-w-0 p-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent font-bold focus:ring-2 focus:ring-emerald-500 outline-none"
                                        />
                                        <span className="text-sm text-gray-500">{entry.currency_code}</span>
                                    </div>
                                )}
                                <p className="text-xs text-gray-400">
                                    {action === 'keep' && "It doesn't follow changes to the transaction — adjust it here if needed."}
                                    {action === 'detach' && 'Stays in the balance, no longer linked to this transaction.'}
                                    {action === 'remove' && 'Taken out of the balance.'}
                                </p>
                            </div>
                        );
                    })}

                    <div className="flex items-center gap-3">
                        <input
                            type="checkbox"
                            id="balanceOn"
                            checked={balanceOn}
                            onChange={(e) => setBalanceOn(e.target.checked)}
                            className="w-5 h-5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        />
                        <label htmlFor="balanceOn" className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer select-none">
                            {linkedEntries.length > 0 ? 'Balance another amount' : 'Balance it'}{' '}
                            <span className="text-gray-400 text-xs block sm:inline">
                                {paymentMonthDate
                                    ? `(charged in ${monthLabel(paymentMonthDate)})`
                                    : `(outside the budget, e.g. unexpected ${direction})`}
                            </span>
                        </label>
                    </div>
                    {balanceOn && (
                        <div className="space-y-1">
                            <div className="relative flex items-center gap-2">
                                <AmountInput
                                    value={balanceAmount}
                                    onChange={v => { setBalanceAmount(v); setBalanceAmountEdited(true); }}
                                    className="flex-1 min-w-0 p-2 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent font-bold focus:ring-2 focus:ring-emerald-500 outline-none"
                                />
                                <span className="text-sm text-gray-500">{currencyCode}</span>
                            </div>
                            {paymentMonthDate && (
                                <div className="flex bg-gray-100 dark:bg-zinc-800 p-1 rounded-lg">
                                    {(['card', 'unexpected'] as const).map(k => (
                                        <button
                                            key={k}
                                            type="button"
                                            onClick={() => setBalanceKind(k)}
                                            className={cn(
                                                "flex-1 py-1.5 rounded-md text-xs font-semibold transition-all",
                                                balanceKind === k
                                                    ? "bg-white dark:bg-zinc-700 text-gray-900 dark:text-white shadow-sm"
                                                    : "text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
                                            )}
                                        >
                                            {k === 'card' ? `${monthLabel(date)}'s spending` : `Unexpected ${direction}`}
                                        </button>
                                    ))}
                                </div>
                            )}
                            <p className="text-xs text-gray-400">
                                {paymentMonthDate && balanceKind === 'card'
                                    ? `Paid by card, so ${monthLabel(date)} keeps this money: ${direction === 'expense' ? 'takes it off' : 'adds it to'} what ${monthLabel(date)} needs from savings.`
                                    : `${direction === 'expense' ? 'Adds this amount to' : 'Takes this amount off'} what ${paymentMonthDate ? monthLabel(paymentMonthDate) : 'this month'} needs from savings.`}
                                {' '}Defaults to the full amount — change it to balance only part.
                            </p>
                        </div>
                    )}
                </div>
            )}

            {/* Error Message */}
            {error && (
                <div role="alert" className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-300 rounded-xl text-sm">
                    {error}
                </div>
            )}

            <SaveBar
                verb={importEntry ? 'Add' : 'Save'}
                category={category}
                tag={tag}
                ready={categoryFits && !!tag.trim()}
                loading={isLoading}
                onCancel={onCancel}
                // On the Add page the bar has to clear the phone's bottom navigation.
                className={cn('!mt-0', !onCancel && 'bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:bottom-0 rounded-b-2xl')}
            />
        </form>
    );
}
