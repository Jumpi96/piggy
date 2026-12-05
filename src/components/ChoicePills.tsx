import { cn } from '../lib/utils';

export function ChoicePills<T extends string>({ label, options, value, onChange }: {
    label: string,
    options: Array<{ value: T, label: string }>,
    value: string,
    onChange: (value: T) => void,
}) {
    return (
        <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
            {options.map(option => (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={value === option.value}
                    onClick={() => onChange(option.value)}
                    className={cn(
                        'min-h-10 px-3 py-2 rounded-xl border text-sm font-semibold transition-colors',
                        value === option.value
                            ? 'bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-900'
                            : 'bg-white border-zinc-200 text-zinc-900 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100'
                    )}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}
