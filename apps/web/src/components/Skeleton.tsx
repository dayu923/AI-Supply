import { Card } from '@dayu/ui'

export function ListSkeleton({ label }: { label: string }) {
    return (
        <Card className="service-card list-skeleton">
            <div role="status" aria-label={label}>
                <div className="skeleton-line skeleton-heading" aria-hidden="true" />
                {Array.from({ length: 3 }, (_, index) => (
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
