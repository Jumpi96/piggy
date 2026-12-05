import { CATEGORIES } from '../lib/constants';
import type { Direction } from '../types';
import { labelClass } from './formStyles';
import { ChoicePills } from './ChoicePills';

/** One-tap category choice, limited to the categories of the direction. */
export function CategoryPills({ direction, value, onChange }: {
    direction: Direction,
    value: string,
    onChange: (category: string) => void,
}) {
    const names = CATEGORIES.filter(c => c.direction === direction).map(c => c.name);
    // A stored category that is no longer in the list stays visible rather than hidden.
    if (value && !names.includes(value)) names.push(value);

    return (
        <div>
            <span className={labelClass}>Category</span>
            <ChoicePills
                label="Category"
                options={names.map(name => ({ value: name, label: name }))}
                value={value}
                onChange={onChange}
            />
        </div>
    );
}
