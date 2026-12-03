import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { create } from 'zustand'
import { ArrowDown, ArrowUp, ArrowUpRight, Check, PackageOpen, Sparkles } from 'lucide-react'
import { Card } from '@dayu/ui'
import { filterProducts, getCategories, getProducts, type Product } from '../lib/catalog'
import type { zh } from '../i18n/messages/site'
import { useI18n } from '../i18n'
import { categoryCover } from '../lib/productCover'

const useCatalog = create<{ categoryId: number | null; select: (id: number) => void }>((set) => ({
    categoryId: null,
    select: (id) => set({ categoryId: id })
}))

function Status({ title, detail, retry, retryLabel }: { title: string; detail: string; retry?: () => void; retryLabel?: string }) {
    return (
        <div className="catalog-status" role={retry ? 'alert' : 'status'}>
            <span className="status-symbol" aria-hidden="true">
                <PackageOpen />
            </span>
            <h3>{title}</h3>
            <p>{detail}</p>
            {retry && (
                <button className="button-primary" onClick={retry}>
                    {retryLabel} <ArrowUpRight aria-hidden="true" />
                </button>
            )}
        </div>
    )
}

function ProductCard({
    product,
    index,
    categoryId,
    categoryName,
    t
}: {
    product: Product
    index: number
    categoryId: number
    categoryName: string
    t: typeof zh
}) {
    const to = '/product/' + categoryId + '/' + product.id
    const image = categoryCover(categoryName, product.name)
    return (
        <motion.div
            className="product-motion"
            initial={{ opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.1 }}
            transition={{ duration: 0.28, delay: Math.min(index, 5) * 0.035 }}
            whileHover={{ y: -4 }}
        >
            <Card className="product-card">
                <Link className="product-cover" to={to} aria-label={t.productNotice(product.name)}>
                    <span className="product-cover-fallback" aria-hidden="true">
                        <span>DAYU.AI</span>
                        <PackageOpen />
                    </span>
                    {image && (
                        <img
                            src={image}
                            alt=""
                            loading="lazy"
                            onError={(event) => {
                                event.currentTarget.hidden = true
                            }}
                        />
                    )}
                </Link>
                <div className="product-body">
                    <span className="product-kicker">{product.tags?.length ? product.tags.join(' · ') : t.digitalProduct}</span>
                    <h3 title={product.name}>
                        <Link to={to}>{product.name}</Link>
                    </h3>
                    <div className="product-bottom">
                        <div className="price-group">
                            <span>{t.priceLabel}</span>
                            <strong className="price">
                                <small>{product.currency}</small>
                                {product.price}
                            </strong>
                        </div>
                        <Link to={to} aria-label={t.productNotice(product.name)} className="product-action">
                            {t.viewProduct} <ArrowUpRight aria-hidden="true" />
                        </Link>
                    </div>
                </div>
            </Card>
        </motion.div>
    )
}

function ProductSkeletons() {
    return (
        <div className="product-grid" aria-hidden="true">
            {Array.from({ length: 6 }, (_, index) => (
                <div className="product-motion" key={index}>
                    <Card className="product-card product-skeleton">
                        <div className="product-cover" />
                        <span />
                        <span />
                    </Card>
                </div>
            ))}
        </div>
    )
}

export function Home() {
    const { locale, site: t } = useI18n()
    const [search, setSearch] = useState('')
    const { categoryId: chosenId, select } = useCatalog()
    const categoriesQuery = useQuery({ queryKey: ['categories'], queryFn: getCategories })
    const categories = categoriesQuery.data ?? []
    const selected = categories.find((category) => category.id === chosenId) ?? categories[0]
    const productsQuery = useQuery({
        queryKey: ['products', selected?.id],
        queryFn: () => getProducts(selected!.id),
        enabled: selected !== undefined
    })
    const visibleProducts = filterProducts(productsQuery.data ?? [], search)

    return (
        <>
            <section className="store-intro" aria-labelledby="hero-title">
                <div>
                    <span className="store-kicker">{t.eyebrow}</span>
                    <h1 id="hero-title">
                        {t.heroFirst}
                        <br />
                        <span>{t.heroSecond}</span>
                    </h1>
                    <p>{t.heroBody}</p>
                    <div className="store-actions">
                        <motion.a className="store-primary" href="#catalog" whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}>
                            {t.heroExplore} <ArrowDown aria-hidden="true" />
                        </motion.a>
                        <Link className="store-secondary" to="/orders">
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
                    <div className="art-card art-card-back">
                        <span>DAYU.AI</span>
                        <b>
                            Digital
                            <br />
                            Goods
                        </b>
                        <Sparkles className="art-symbol" />
                    </div>
                    <div className="art-card art-card-front">
                        <span>DAYU / CATALOG</span>
                        <b>
                            AI
                            <Sparkles />
                        </b>
                        <small>DISCOVER WHAT'S NEXT</small>
                    </div>
                    <Sparkles className="art-orbit art-orbit-one" />
                    <Sparkles className="art-orbit art-orbit-two" />
                </div>
            </section>

            <section className="catalog-section" id="catalog" aria-labelledby="catalog-title">
                <div className="section-heading">
                    <div>
                        <span className="section-kicker">{t.catalogKicker}</span>
                        <h2 id="catalog-title">{t.catalogFirst}</h2>
                        <p>{t.catalogBody}</p>
                        {locale === 'en' && <p className="source-language-note">{t.sourceNames}</p>}
                    </div>
                    <input
                        className="product-search"
                        type="search"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t.searchProducts}
                        aria-label={t.searchProducts}
                    />
                </div>
                {categoriesQuery.isPending ? (
                    <div role="status" aria-label={t.loadingCategories}>
                        <div className="category-list category-skeleton" aria-hidden="true">
                            {Array.from({ length: 4 }, (_, index) => (
                                <span key={index} />
                            ))}
                        </div>
                        <ProductSkeletons />
                    </div>
                ) : categoriesQuery.isError ? (
                    <Status title={t.categoriesError} detail={t.categoriesErrorDetail} retryLabel={t.retry} retry={() => void categoriesQuery.refetch()} />
                ) : categories.length === 0 ? (
                    <Status title={t.categoriesEmpty} detail={t.categoriesEmptyDetail} />
                ) : (
                    <>
                        <div className="category-scroll">
                            <div className="category-list" role="group" aria-label={t.categoriesLabel}>
                                {categories.map((category) => (
                                    <motion.button
                                        type="button"
                                        key={category.id}
                                        className={selected?.id === category.id ? 'category active' : 'category'}
                                        onClick={() => {
                                            select(category.id)
                                            setSearch('')
                                        }}
                                        aria-pressed={selected?.id === category.id}
                                        whileTap={{ scale: 0.96 }}
                                    >
                                        {category.name}
                                    </motion.button>
                                ))}
                            </div>
                        </div>
                        <div className="catalog-meta">
                            <strong>{selected?.name}</strong>
                            <span>{t.productsCount(search ? visibleProducts.length : (productsQuery.data?.length ?? selected?.commodity_count ?? 0))}</span>
                        </div>
                        {productsQuery.isPending ? (
                            <div role="status" aria-label={t.loadingProducts}>
                                <ProductSkeletons />
                            </div>
                        ) : productsQuery.isError ? (
                            <Status title={t.productsError} detail={t.productsErrorDetail} retryLabel={t.retry} retry={() => void productsQuery.refetch()} />
                        ) : visibleProducts.length ? (
                            <div className="product-grid">
                                {visibleProducts.map((product, index) => (
                                    <ProductCard key={product.id} product={product} categoryId={selected.id} categoryName={selected.name} index={index} t={t} />
                                ))}
                            </div>
                        ) : (
                            <Status title={search ? t.searchEmpty : t.productsEmpty} detail={search ? t.searchEmptyDetail : t.productsEmptyDetail} />
                        )}
                    </>
                )}
            </section>
            <div className="home-back-top">
                <a href="#top">
                    {t.backToTop} <ArrowUp aria-hidden="true" />
                </a>
            </div>
        </>
    )
}
