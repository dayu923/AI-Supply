import { Link, Navigate, useLocation } from 'react-router-dom'
import { ArrowUp, ArrowUpRight, Check, Sparkles } from 'lucide-react'
import { useI18n } from '../i18n'
import { Recommendations } from './Catalog'

export function Home() {
    const { site: t } = useI18n()
    const { hash, search } = useLocation()
    if (hash === '#catalog') return <Navigate to={'/catalog' + search} replace />

    return (
        <>
            <section className="store-intro" aria-labelledby="hero-title">
                <div>
                    <span className="store-kicker"><Sparkles aria-hidden="true" />{t.eyebrow}</span>
                    <h1 id="hero-title">
                        {t.heroFirst}
                        <br />
                        <span>{t.heroSecond}</span>
                    </h1>
                    <p>{t.heroBody}</p>
                    <div className="store-actions button-pair">
                        <Link className="button-primary" to="/catalog">
                            {t.heroExplore} <ArrowUpRight aria-hidden="true" />
                        </Link>
                        <Link className="secondary-button" to="/orders">
                            {t.orders} <ArrowUpRight aria-hidden="true" />
                        </Link>
                    </div>
                    <div className="store-perks">
                        {t.heroPerks.map((perk) => (
                            <span key={perk}>
                                <Check aria-hidden="true" />
                                {perk}
                            </span>
                        ))}
                    </div>
                </div>
                <div className="store-intro-art" aria-hidden="true">
                    <img className="store-art-landscape" src="/hero/glass-ribbon.jpg" width={1200} height={900} alt="" fetchPriority="high" />
                    <img className="store-art-portrait" src="/hero/lavender-prism.jpg" width={1200} height={900} alt="" />
                </div>
            </section>

            <Recommendations />
            <div className="home-back-top">
                <a href="#top">
                    {t.backToTop} <ArrowUp aria-hidden="true" />
                </a>
            </div>
        </>
    )
}
