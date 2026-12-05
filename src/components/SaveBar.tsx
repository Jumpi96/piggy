import { Loader2, X } from 'lucide-react';
import { cn } from '../lib/utils';

/** Sticky save button that says what it will save. */
export function SaveBar({ verb, category, tag, ready, loading, onCancel, className }: {
    verb: 'Add' | 'Save',
    category: string,
    tag: string,
    ready: boolean,
    loading: boolean,
    onCancel?: () => void,
    className?: string,
}) {
    return (
        <div className={cn(
            'sticky bottom-0 z-20 flex gap-2 pt-6 pb-4 bg-linear-to-b from-transparent to-white to-30% dark:to-zinc-900',
            className
        )}>
            {onCancel && (
                <button
                    type="button"
                    onClick={onCancel}
                    disabled={loading}
                    aria-label="Cancel"
                    className="flex w-14 shrink-0 items-center justify-center rounded-2xl bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                >
                    <X className="w-5 h-5" />
                </button>
            )}
            <button
                type="submit"
                disabled={!ready || loading}
                className="flex min-h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-3 font-bold text-white hover:bg-emerald-700 transition-colors disabled:opacity-45"
            >
                {loading
                    ? <Loader2 className="animate-spin" />
                    : <span className="truncate">{ready ? `${verb} · ${category} · ${tag.trim()}` : 'Pick a category and tag'}</span>}
            </button>
        </div>
    );
}
