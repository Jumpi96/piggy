import { suggestionReason, type Suggestion, type SuggestionQuery } from '../lib/suggestions';
import { cn, normalizeForComparison } from '../lib/utils';
import { labelClass } from './formStyles';

/** Suggested category/tag pairs. Nothing is filled until one is tapped. */
export function SuggestionButtons({ suggestions, query, category, tag, onPick }: {
    suggestions: Suggestion[],
    query: SuggestionQuery,
    category: string,
    tag: string,
    onPick: (suggestion: Suggestion) => void,
}) {
    if (suggestions.length === 0) return null;

    return (
        <div>
            <div className={cn(labelClass, 'flex justify-between')}>
                <span>Suggested</span>
                <span className="font-medium">{suggestions[0].weak ? 'weak guess' : 'from your history'}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
                {suggestions.map(suggestion => {
                    const selected = category === suggestion.category &&
                        normalizeForComparison(tag) === normalizeForComparison(suggestion.tag);
                    return (
                        <button
                            key={`${suggestion.category}:${suggestion.tag}`}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => onPick(suggestion)}
                            className={cn(
                                'flex min-w-0 min-h-21 flex-col gap-0.5 rounded-2xl border-[1.5px] p-3 text-left transition-colors',
                                suggestion.weak && 'border-dashed',
                                selected
                                    ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-900/40'
                                    : 'border-zinc-200 dark:border-zinc-700'
                            )}
                        >
                            <span className="text-[13px] text-zinc-500 dark:text-zinc-400">{suggestion.category}</span>
                            <span className={cn('font-bold wrap-anywhere', selected && 'text-emerald-700 dark:text-emerald-400')}>
                                {suggestion.tag}
                            </span>
                            <span className="mt-auto text-[13px] leading-snug text-zinc-500 dark:text-zinc-400">
                                {suggestionReason(suggestion, query)}
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
