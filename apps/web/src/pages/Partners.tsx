import { ArrowDown, BadgeCheck, Check, ChevronDown, Crown, Gem, Gift, Handshake, MessageCircle, Rocket, Sparkles } from 'lucide-react'
import { useI18n } from '../i18n'
import './partners.css'

const copy = {
    zh: {
        badge: '代理合作',
        title: '一起卖 AI 会员，',
        titleAccent: '赚你自己的那份。',
        intro: '源头货源、自动发卡、便捷交付。你负责把客户带来，发货与售后交给我们。',
        heroButton: '了解代理方案',
        learn: '了解合伙人',
        perks: ['源头货源', '自动发卡', '售后支持'],
        choose: '选一种合作方式',
        chooseIntro: '想先试试，选代理；想把生意做成自己的品牌，选合伙人。',
        entry: '入门',
        premium: '尊享',
        agent: '代理',
        partner: '合伙人',
        agentIntro: '轻松开店，主站提供收款、发货与售后支持',
        partnerIntro: '独立品牌、独立收款，打造自己的商城',
        once: '一次性开通',
        setup: '一次性搭建',
        refundBadge: '卖满 ¥3,000 且 15 单，¥188 全额返还',
        partnerBadge: '货款直接进入你自己的账户',
        agentFeatures: ['专属分站，可绑定自己的域名', '享代理拿货价，售价自己定', '主站统一收款、自动发卡、售后', '卖货收益进入代理余额'],
        partnerFeatures: [
            '独立商城与管理后台，用你自己的品牌',
            '支付宝和 USDT 收款配置搭建',
            '赠送一个可用域名',
            '赠送首月服务器',
            '接入卡密兑换站，客户自助充值',
            '享代理拿货价',
            '一对一部署，1–2 天交付'
        ],
        purchase: '购买接口即将开放',
        purchaseNote: '价格与方案暂为展示',
        priceBadge: '代理专享',
        priceTitle: '拿货价，比主站还低',
        priceIntro: '开通代理即享，售价由你自己定。',
        lower: '代理参考价',
        priceNote: '价格仅供展示，具体以实际开通页面为准',
        refundTitle: '¥188 开通费，卖出来就还你',
        refundIntro: '在你的分站累计卖满 ¥3,000，并且成交满 15 单，开通费全额返还。',
        refundItems: ['只计算客户在你分站付款且已过确认期的订单', '退款订单和自己给自己下的单不计入', '没有时间限制，达到条件即可返还'],
        example: '返还进度示例',
        sales: '累计销售额',
        orders: '成交订单',
        exampleNote: '两项都达标后，¥188 自动返还',
        compare: '代理和合伙人有什么不同',
        comparison: [
            ['收款', '主站代收，收益提现', '直接进入自己的账户'],
            ['店铺', '主站分站，可绑定域名', '独立商城与后台'],
            ['品牌', '自定义店名与联系方式', '完全自有品牌'],
            ['服务器', '不需要', '赠送首月服务器'],
            ['交付', '24 小时内开通', '一对一部署，1–2 天'],
            ['费用', '¥188，达标全额返还', '¥888，一次性'],
            ['适合', '刚起步，想先试试', '有稳定客源，想做大']
        ],
        steps: '开通流程',
        stepItems: [
            ['选择合作方案', '对比代理与合伙人，选择适合自己的方式。'],
            ['确认方案信息', '开通方式和相关信息将于购买入口开放后公布。'],
            ['设置店铺，开始卖', '设置店铺信息，分享给你的客户。']
        ],
        faq: '常见问题',
        faqs: [
            ['¥188 什么时候返还？', '分站累计销售额达到 ¥3,000 且成交 15 单后返还，具体规则以开通时展示的条款为准。'],
            ['合伙人需要自己准备什么？', '需要准备品牌信息和收款配置，具体要求将在开通时公布。'],
            ['可以发展下级代理吗？', '具体合作方式将在开通时公布。'],
            ['售后谁负责？', '代理方案由主站提供售后支持，合伙人方案的具体安排将在开通时公布。'],
            ['开通后可以退款吗？', '退款条件以实际开通时展示的条款为准。']
        ],
        cta: '准备好开始了吗？',
        ctaIntro: '选择适合你的合作方式，开启你的数字商品生意。',
        contact: '有问题？联系我们'
    },
    en: {
        badge: 'Partnerships',
        title: 'Sell AI memberships,',
        titleAccent: 'build something of your own.',
        intro: 'Digital products, automatic delivery and support for your customers.',
        heroButton: 'Explore reseller plans',
        learn: 'Explore partnership',
        perks: ['Direct supply', 'Automatic delivery', 'After-sales support'],
        choose: 'Choose how to work together',
        chooseIntro: 'Start as a reseller, or build a store with your own brand as a partner.',
        entry: 'STARTER',
        premium: 'PREMIUM',
        agent: 'Reseller',
        partner: 'Partner',
        agentIntro: 'Start a store with payment, delivery and support from the main site.',
        partnerIntro: 'Your own brand, storefront and payment account.',
        once: 'one-time activation',
        setup: 'one-time setup',
        refundBadge: 'Get ¥188 back after ¥3,000 in sales and 15 orders',
        partnerBadge: 'Payments go directly to your account',
        agentFeatures: [
            'Your own sub-store with a custom domain',
            'Reseller prices with your own retail prices',
            'Payments, delivery and support by the main site',
            'Sales proceeds credited to your reseller balance'
        ],
        partnerFeatures: [
            'Independent storefront and admin under your brand',
            'Alipay and USDT payment setup',
            'A domain included',
            'First month of hosting included',
            'Redemption site for customer self-service',
            'Reseller pricing',
            'Personal setup in 1–2 days'
        ],
        purchase: 'Purchasing coming soon',
        purchaseNote: 'Plans and prices shown as examples',
        priceBadge: 'RESELLER PRICING',
        priceTitle: 'Better prices for your store',
        priceIntro: 'Choose your own retail price with reseller pricing.',
        lower: 'Example reseller price',
        priceNote: 'Example prices; final prices appear when purchasing is available.',
        refundTitle: 'Earn back your ¥188 activation fee',
        refundIntro: 'The fee is returned once your store reaches ¥3,000 in sales and 15 completed orders.',
        refundItems: ['Only confirmed customer orders count', 'Refunded and self-purchased orders do not count', 'There is no time limit'],
        example: 'Example progress',
        sales: 'Total sales',
        orders: 'Completed orders',
        exampleNote: '¥188 is returned when both goals are met',
        compare: 'Reseller or partner?',
        comparison: [
            ['Payments', 'Collected by the main site', 'Directly to your account'],
            ['Store', 'Sub-store with custom domain', 'Independent store and admin'],
            ['Brand', 'Custom store name and contact', 'Your own brand'],
            ['Hosting', 'Not needed', 'First month included'],
            ['Delivery', 'Activation within 24 hours', 'Personal setup in 1–2 days'],
            ['Cost', '¥188, refundable after goals', '¥888, one-time'],
            ['Best for', 'Getting started', 'Growing an established business']
        ],
        steps: 'How to get started',
        stepItems: [
            ['Choose a plan', 'Compare the reseller and partner options.'],
            ['Confirm plan details', 'Activation details will be published when purchasing is available.'],
            ['Set up your store', 'Add your store information and share it with customers.']
        ],
        faq: 'Frequently asked questions',
        faqs: [
            ['When is the ¥188 returned?', 'After ¥3,000 in sales and 15 completed orders, subject to the terms shown at activation.'],
            ['What does a partner need?', 'Prepare your brand details and payment information. Requirements will be published at activation.'],
            ['Can I recruit sub-resellers?', 'Partnership details will be published at activation.'],
            ['Who handles support?', 'The reseller plan includes support from the main site. Partner arrangements will be published at activation.'],
            ['Can I get a refund?', 'Refunds are subject to the terms shown at activation.']
        ],
        cta: 'Ready to get started?',
        ctaIntro: 'Choose a plan and start your digital goods business.',
        contact: 'Questions? Contact us'
    }
}

export function Partners() {
    const { locale } = useI18n()
    const t = copy[locale]
    const prices = [
        ['Go', '31'],
        ['Plus', '110'],
        ['Pro 10x', '610'],
        ['Pro 20x', '1,000'],
        ['Pro 50x', '3,050']
    ]
    return (
        <div className="partners-page">
            <section className="partners-hero">
                <span className="partner-pill">
                    <Handshake />
                    {t.badge}
                </span>
                <h1>
                    {t.title}
                    <br />
                    <span>{t.titleAccent}</span>
                </h1>
                <p>{t.intro}</p>
                <div className="partner-hero-actions">
                    <a className="partner-button blue" href="#plans">
                        {t.heroButton}
                        <ArrowDown />
                    </a>
                    <a className="partner-button light" href="#plans">
                        {t.learn}
                        <ChevronDown />
                    </a>
                </div>
                <div className="partner-perks">
                    {t.perks.map((item) => (
                        <span key={item}>
                            <BadgeCheck />
                            {item}
                        </span>
                    ))}
                </div>
            </section>
            <section id="plans" className="partner-section">
                <div className="partner-heading">
                    <h2>{t.choose}</h2>
                    <p>{t.chooseIntro}</p>
                </div>
                <div className="partner-plans">
                    <article className="partner-plan">
                        <span className="plan-badge">
                            <Rocket />
                            {t.entry}
                        </span>
                        <h3>{t.agent}</h3>
                        <p>{t.agentIntro}</p>
                        <div className="plan-price">
                            ¥188 <small>{t.once}</small>
                        </div>
                        <div className="plan-notice">
                            <Gift />
                            {t.refundBadge}
                        </div>
                        <ul>
                            {t.agentFeatures.map((item) => (
                                <li key={item}>
                                    <Check />
                                    {item}
                                </li>
                            ))}
                        </ul>
                        <button className="partner-button blue" disabled>
                            {t.purchase}
                        </button>
                        <small className="plan-footnote">{t.purchaseNote}</small>
                    </article>
                    <article className="partner-plan premium">
                        <span className="plan-badge">
                            <Crown />
                            {t.premium}
                        </span>
                        <h3>{t.partner}</h3>
                        <p>{t.partnerIntro}</p>
                        <div className="plan-price">
                            ¥888 <small>{t.setup}</small>
                        </div>
                        <div className="plan-notice">
                            <Gem />
                            {t.partnerBadge}
                        </div>
                        <ul>
                            {t.partnerFeatures.map((item) => (
                                <li key={item}>
                                    <Check />
                                    {item}
                                </li>
                            ))}
                        </ul>
                        <button className="partner-button gold" disabled>
                            {t.purchase}
                        </button>
                        <small className="plan-footnote">{t.purchaseNote}</small>
                    </article>
                </div>
            </section>
            <section className="partner-section">
                <div className="partner-heading">
                    <span className="partner-pill">
                        <Sparkles />
                        {t.priceBadge}
                    </span>
                    <h2>{t.priceTitle}</h2>
                    <p>{t.priceIntro}</p>
                </div>
                <div className="partner-prices">
                    {prices.map(([name, price], index) => (
                        <article key={name} className={index === 1 ? 'partner-price-card featured' : 'partner-price-card'}>
                            <span>ChatGPT</span>
                            <h3>{name}</h3>
                            <strong>
                                <small>¥</small>
                                {price}
                            </strong>
                            <em>{t.lower}</em>
                        </article>
                    ))}
                </div>
                <p className="partner-price-note">{t.priceNote}</p>
            </section>
            <section className="partner-refund">
                <div>
                    <h2>{t.refundTitle}</h2>
                    <p>{t.refundIntro}</p>
                    <ul>
                        {t.refundItems.map((item) => (
                            <li key={item}>
                                <Check />
                                {item}
                            </li>
                        ))}
                    </ul>
                </div>
                <div className="partner-progress">
                    <span>{t.example}</span>
                    <div>
                        <span>{t.sales}</span>
                        <strong>
                            ¥2,160 <small>/ ¥3,000</small>
                        </strong>
                    </div>
                    <div className="progress-track">
                        <i style={{ width: '72%' }} />
                    </div>
                    <div>
                        <span>{t.orders}</span>
                        <strong>
                            11 <small>/ 15</small>
                        </strong>
                    </div>
                    <div className="progress-track">
                        <i style={{ width: '73%' }} />
                    </div>
                    <p>
                        <Sparkles />
                        {t.exampleNote}
                    </p>
                </div>
            </section>
            <section className="partner-section">
                <div className="partner-heading">
                    <h2>{t.compare}</h2>
                </div>
                <div className="partner-table-wrap">
                    <table className="partner-table">
                        <thead>
                            <tr>
                                <th></th>
                                <th>{t.agent}</th>
                                <th>
                                    <Crown />
                                    {t.partner}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {t.comparison.map(([label, agent, partner]) => (
                                <tr key={label}>
                                    <th scope="row">{label}</th>
                                    <td>{agent}</td>
                                    <td>{partner}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>
            <section className="partner-info">
                <article>
                    <h2>{t.steps}</h2>
                    <ol>
                        {t.stepItems.map(([title, detail], index) => (
                            <li key={title}>
                                <span>{index + 1}</span>
                                <div>
                                    <strong>{title}</strong>
                                    <p>{detail}</p>
                                </div>
                            </li>
                        ))}
                    </ol>
                </article>
                <article>
                    <h2>{t.faq}</h2>
                    <div className="partner-faq">
                        {t.faqs.map(([question, answer]) => (
                            <details key={question}>
                                <summary>
                                    {question}
                                    <ChevronDown />
                                </summary>
                                <p>{answer}</p>
                            </details>
                        ))}
                    </div>
                </article>
            </section>
            <section className="partner-cta">
                <h2>{t.cta}</h2>
                <p>{t.ctaIntro}</p>
                <a className="partner-button blue" href="#plans">
                    {t.heroButton}
                    <ArrowDown />
                </a>
                <a href="#footer">
                    <MessageCircle />
                    {t.contact}
                </a>
            </section>
        </div>
    )
}
