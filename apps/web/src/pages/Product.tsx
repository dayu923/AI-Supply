import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type SyntheticEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ArrowUpRight, Info, PackageOpen } from 'lucide-react'
import { Card } from '@dayu/ui'
import { getItemPayments, getStock, getValuation } from '../api'
import { coverUrl, getProducts } from '../catalog'
import { zh } from '../serviceCopy'
import { Heading, Result, useServiceText } from './ServicePieces'

function CheckoutDialog({ t, onClose }: { t: typeof zh; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <motion.dialog ref={dialog} className="checkout-dialog" aria-labelledby="checkout-dialog-title" onCancel={(event: SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); onClose() }} onClick={(event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) onClose() }} initial={{ opacity: 0, y: 20, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: .97 }} transition={{ duration: .22 }}>
    <div className="checkout-dialog-content"><span className="dialog-symbol" aria-hidden="true"><Info /></span><span className="section-kicker">{t.infoKicker}</span><h2 id="checkout-dialog-title">{t.productInfoTitle}</h2><p>{t.productCheckout}</p><button type="button" className="button-primary" onClick={onClose}>{t.close}</button></div>
  </motion.dialog>
}

export function Product() {
  const { t } = useServiceText()
  const params = useParams()
  const categoryId = Number(params.categoryId)
  const itemId = Number(params.itemId)
  const valid = Number.isSafeInteger(categoryId) && categoryId > 0 && Number.isSafeInteger(itemId) && itemId > 0
  const products = useQuery({ queryKey: ['products', categoryId], queryFn: () => getProducts(categoryId), enabled: valid, retry: false })
  const product = products.data?.find(item => item.id === itemId)
  const image = coverUrl(product?.cover)
  const payments = useQuery({ queryKey: ['item-payments', itemId], queryFn: () => getItemPayments(itemId), enabled: Boolean(product), retry: false })
  const [contact, setContact] = useState('')
  // shortcut: SKU choices are undocumented, accept the raw option value until a product detail contract exists.
  const [race, setRace] = useState('')
  const [quantity, setQuantity] = useState(1)
  const [showCheckoutInfo, setShowCheckoutInfo] = useState(false)
  const stock = useMutation({ mutationFn: () => getStock(itemId, quantity, contact, race) })
  const valuation = useMutation({ mutationFn: () => getValuation(itemId, quantity, contact, race) })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!Number.isSafeInteger(quantity) || quantity < 1) return
    stock.mutate()
    valuation.mutate()
  }
  return <><Heading title={t.productTitle} intro={t.productCheck} /><Link className="back-link" to="/#catalog"><ArrowLeft aria-hidden="true" /> {t.productBack}</Link>
    <Result loading={products.isPending && valid} error={products.error} retry={() => void products.refetch()} empty={!valid || Boolean(products.data && !product)} emptyText={t.productMissing}>
      {product && <div className="service-grid">
        <Card className="service-card product-detail">
          <div className="detail-cover"><span className="product-cover-fallback" aria-hidden="true"><span>DAYU.AI</span><PackageOpen /></span>{image && <img src={image} alt="" onError={event => { event.currentTarget.hidden = true }} />}</div>
          <span className="section-kicker">{t.catalogKicker}</span><h2>{product.name}</h2><div className="price"><small>¥</small>{product.price}</div><p className="muted-note">{t.productCheckout}</p><motion.button type="button" className="secondary-button" onClick={() => setShowCheckoutInfo(true)} whileTap={{ scale: .96 }}>{t.productInfoButton} <ArrowUpRight aria-hidden="true" /></motion.button>
        </Card>
        <Card className="service-card"><h2>{t.productCheck}</h2><form className="service-form" onSubmit={submit}><label>{t.productQuantity}<input type="number" min="1" step="1" required value={quantity} onChange={event => { setQuantity(Number(event.target.value)); stock.reset(); valuation.reset() }} /></label><label>{t.productContact}<input value={contact} onChange={event => { setContact(event.target.value); stock.reset(); valuation.reset() }} /></label><small>{t.productContactHint}</small><label>{t.productOption}<input value={race} onChange={event => { setRace(event.target.value); stock.reset(); valuation.reset() }} /></label><small>{t.productOptionHint}</small><button className="button-primary" disabled={stock.isPending || valuation.isPending}>{t.productCheckButton}</button></form>
          {valuation.data && <p>{t.productPrice}: ¥{valuation.data.price}</p>}
          {stock.data && <p>{t.productStock}: {stock.data.stock}</p>}
          {(stock.error || valuation.error) && <p role="alert" className="form-error">{t.error}</p>}
        </Card>
        <Card className="service-card"><h2>{t.productPayments}</h2><Result loading={payments.isPending} error={payments.error} retry={() => void payments.refetch()} empty={payments.data?.length === 0}><div className="payment-list">{payments.data?.map(method => <span key={method.id}>{method.name}</span>)}</div></Result></Card>
      </div>}
    </Result>
    <AnimatePresence>{showCheckoutInfo && <CheckoutDialog t={t} onClose={() => setShowCheckoutInfo(false)} />}</AnimatePresence>
  </>
}
