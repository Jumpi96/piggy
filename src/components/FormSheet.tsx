/** A form in a bottom sheet on phones, a centred dialog from md up. */
export function FormSheet({ label, children }: { label: string, children: React.ReactNode }) {
    return (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 backdrop-blur-sm md:items-center md:p-4">
            <div
                role="dialog"
                aria-modal="true"
                aria-label={label}
                className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl border border-zinc-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl md:rounded-3xl"
            >
                <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-zinc-200 dark:bg-zinc-700 md:hidden" />
                {children}
            </div>
        </div>
    );
}
