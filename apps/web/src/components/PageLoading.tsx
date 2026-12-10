import './PageLoading.css'

export function PageLoading({ label, screen = false }: { label: string; screen?: boolean }) {
    const Container = screen ? 'main' : 'div'
    return (
        <Container className={screen ? 'page-loading page-loading-screen' : 'page-loading'}>
            <div className="page-loader-typewriter" aria-hidden="true">
                <div className="page-loader-slide"><i /></div>
                <div className="page-loader-paper" />
                <div className="page-loader-keyboard" />
            </div>
            <p className="page-loading-label" role="status">{label}</p>
        </Container>
    )
}
