import { useInvitation } from '../lib/invitation'
import { useSession } from '../lib/session'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { create } from 'zustand'
import { ArrowUpRight, PackageOpen } from 'lucide-react'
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
    categoryName,
    t
}: {
    product: Product
    index: number
    categoryName: string
    t: typeof zh
}) {
    const to = '/product/' + product.category_id + '/' + product.id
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
                <Link className="product-cover" to={to} state={{ product }} aria-label={t.productNotice(product.name)}>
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
                        <Link to={to} state={{ product }}>{product.name}</Link>
                    </h3>
                    <div className="product-bottom">
                        <div className="price-group">
                            <span>{t.priceLabel}</span>
                            <strong className="price money">
                                <small className="money-currency">{product.currency}</small>
                                {product.price}
                            </strong>
                        </div>
                        <Link to={to} state={{ product }} aria-label={t.buyProduct(product.name)} className="product-action">
                            {t.buy} <ArrowUpRight aria-hidden="true" />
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

function useStoreProducts(selection: number | 'recommended' | undefined) {
    const session = useSession()
    const invite = useInvitation()
    const ref = session.data ? '' : invite.get('ref') || ''
    return useQuery({
        queryKey: ['products', session.data?.id, ref, selection],
        queryFn: () => getProducts(selection!, ref),
        refetchOnMount: 'always',
        enabled: selection !== undefined && !session.isPending
    })
}

function ProductResults({ query, products, search = '', recommended = false, categoryName }: {
    query: ReturnType<typeof useStoreProducts>
    products: Product[]
    search?: string
    recommended?: boolean
    categoryName?: string
}) {
    const { site: t } = useI18n()
    if (query.isPending || query.isFetching) return <div role="status" aria-label={t.loadingProducts}><ProductSkeletons /></div>
    if (query.isError) return <Status title={t.productsError} detail={t.productsErrorDetail} retryLabel={t.retry} retry={() => void query.refetch()} />
    if (!products.length) return <Status
        title={search ? t.searchEmpty : recommended ? t.recommendedEmpty : t.productsEmpty}
        detail={search ? t.searchEmptyDetail : recommended ? t.categoriesEmptyDetail : t.productsEmptyDetail}
    />
    return <div className="product-grid">
        {products.map((product, index) => (
            <ProductCard key={product.id} product={product} index={index} categoryName={product.categoryName ?? categoryName ?? ''} t={t} />
        ))}
    </div>
}

export function Recommendations() {
    const { site: t } = useI18n()
    const query = useStoreProducts('recommended')
    return <section className="catalog-section recommendations" aria-labelledby="recommendations-title">
        <div className="section-heading">
            <h2 id="recommendations-title">{t.recommended}</h2>
            <Link className="secondary-button" to="/catalog">{t.allProducts} <ArrowUpRight aria-hidden="true" /></Link>
        </div>
        <ProductResults query={query} products={query.data ?? []} recommended />
    </section>
}

export function Catalog() {
    const { locale, site: t } = useI18n()
    const [search, setSearch] = useState('')
    const { categoryId: chosenId, select } = useCatalog()
    const categoriesQuery = useQuery({ queryKey: ['categories'], queryFn: getCategories })
    const categories = categoriesQuery.data ?? []
    const selected = categories.find((category) => category.id === chosenId) ?? categories[0]
    const query = useStoreProducts(selected?.id)
    const products = filterProducts(query.data ?? [], search)

    return <section className="catalog-section" aria-labelledby="catalog-title">
        <div className="section-heading">
            <div>
                <h1 id="catalog-title">{t.catalogFirst}</h1>
                <p>{t.catalogBody}</p>
                {locale === 'en' && <p className="source-language-note">{t.sourceNames}</p>}
            </div>
            <input className="product-search" type="search" value={search}
                onChange={(event) => setSearch(event.target.value)} placeholder={t.searchProducts} aria-label={t.searchProducts} />
        </div>
        {categoriesQuery.isPending ? (
            <div role="status" aria-label={t.loadingCategories}>
                <div className="category-list category-skeleton" aria-hidden="true">
                    {Array.from({ length: 4 }, (_, index) => <span key={index} />)}
                </div>
                <ProductSkeletons />
            </div>
        ) : categoriesQuery.isError ? (
            <Status title={t.categoriesError} detail={t.categoriesErrorDetail} retryLabel={t.retry} retry={() => void categoriesQuery.refetch()} />
        ) : !selected ? (
            <Status title={t.categoriesEmpty} detail={t.categoriesEmptyDetail} />
        ) : <>
            <div className="category-scroll">
                <div className="category-list" role="group" aria-label={t.categoriesLabel}>
                    {categories.map((category) => (
                        <motion.button type="button" key={category.id} className={selected.id === category.id ? 'category active' : 'category'}
                            onClick={() => { select(category.id); setSearch('') }} aria-pressed={selected.id === category.id} whileTap={{ scale: 0.96 }}>
                            {category.name}
                        </motion.button>
                    ))}
                </div>
            </div>
            <div className="catalog-meta">
                <strong>{selected.name}</strong>
                <span>{t.productsCount(search ? products.length : (query.data?.length ?? selected.commodity_count))}</span>
            </div>
            <ProductResults query={query} products={products} search={search} categoryName={selected.name} />
        </>}
    </section>
}
