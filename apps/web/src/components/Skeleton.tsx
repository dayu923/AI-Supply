import { Card } from '@dayu/ui'

export function ListSkeleton({ label, fill = false }: { label: string; fill?: boolean }) {
    return (
        <Card className={fill ? 'service-card list-skeleton list-skeleton-fill' : 'service-card list-skeleton'}>
            <div className="skeleton-heading skeleton-line" aria-hidden="true" />
            <div className="skeleton-rows" role="status" aria-label={label}>
                {Array.from({ length: fill ? 6 : 3 }, (_, index) => (
                    <div className="skeleton-row" aria-hidden="true" key={index}>
                        <span className="skeleton-line" />
                        <span className="skeleton-line" />
                        <span className="skeleton-line" />
                    </div>
                ))}
            </div>
        </Card>
    )
}
