import { useEffect, useRef, useState } from 'react';
import { cn, normalizeForComparison } from '../lib/utils';
import { fieldClass, labelClass } from './formStyles';

/** Tag input with autocomplete over every tag, plus the most recent ones as chips. */
export function TagField({ value, onChange, tags, recentTags }: {
    value: string,
    onChange: (tag: string) => void,
    tags: string[],
    recentTags: string[],
}) {
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const normalized = normalizeForComparison(value);
    // Match text case-and-accent-insensitively
    const matches = tags.filter(t => normalizeForComparison(t).includes(normalized));

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    return (
        <div>
            <div ref={containerRef} className="relative">
                <label className={labelClass} htmlFor="tag">Tag</label>
                <input
                    id="tag"
                    type="text"
                    value={value}
                    onFocus={() => setOpen(true)}
                    onChange={(e) => {
                        onChange(e.target.value);
                        setOpen(true);
                    }}
                    placeholder="Type a tag"
                    className={fieldClass}
                    autoComplete="off"
                />
                {open && matches.length > 0 && (
                    <div className="absolute z-30 w-full mt-1 max-h-48 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 shadow-lg">
                        {matches.map(match => (
                            <button
                                key={match}
                                type="button"
                                className="w-full text-left px-4 py-2 text-sm text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors"
                                onClick={() => {
                                    onChange(match);
                                    setOpen(false);
                                }}
                            >
                                {match}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            {recentTags.length > 0 && (
                <div role="group" aria-label="Recent tags" className="flex gap-1.5 overflow-x-auto scrollbar-none pt-2">
                    {recentTags.map(tag => {
                        const selected = normalizeForComparison(tag) === normalized;
                        return (
                            <button
                                key={tag}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => {
                                    onChange(tag);
                                    setOpen(false);
                                }}
                                className={cn(
                                    'shrink-0 min-h-9 px-3 py-1.5 rounded-full border text-sm font-medium',
                                    selected
                                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400'
                                        : 'border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100'
                                )}
                            >
                                {tag}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
