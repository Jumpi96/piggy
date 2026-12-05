import { cn } from '../lib/utils';
import type { Direction } from '../types';

export function DirectionToggle({ value, onChange }: {
    value: Direction,
    onChange: (direction: Direction) => void,
}) {
    return (
        <div role="group" aria-label="Direction" className="inline-flex shrink-0 rounded-xl bg-zinc-100 dark:bg-zinc-800 p-1 text-[13px] font-semibold">
            {(['expense', 'income'] as const).map(direction => (
                <button
                    key={direction}
                    type="button"
                    aria-pressed={value === direction}
                    onClick={() => onChange(direction)}
                    className={cn(
                        'px-3 py-1.5 rounded-lg transition-colors',
                        value !== direction
                            ? 'text-zinc-500 dark:text-zinc-400'
                            : cn('bg-white dark:bg-zinc-700 shadow-sm', direction === 'expense' ? 'text-red-600 dark:text-red-400' : 'text-sky-600 dark:text-sky-400')
                    )}
                >
                    {direction === 'expense' ? 'Expense' : 'Income'}
                </button>
            ))}
        </div>
    );
}
