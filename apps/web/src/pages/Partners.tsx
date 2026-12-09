import { ArrowDown, BadgeCheck, Check, ChevronDown, Crown, Gem, Handshake, MessageCircle, Rocket } from 'lucide-react'
import { useI18n } from '../i18n'
import './partners.css'

const copy = {
    zh: {
        badge: '代理合作',
        title: '一起卖 AI 会员，',
        titleAccent: '赚你自己的那份。',
        intro: '通过专属链接邀请客户注册，在主站管理客户售价。',
        heroButton: '了解代理方案',
        learn: '了解合伙人',
        perks: ['源头货源', '自动发卡', '售后支持'],
        choose: '选一种合作方式',
        chooseIntro: '想先试试，选代理；想把生意做成自己的品牌，选合伙人。',
        entry: '入门',
        premium: '尊享',
        agent: '代理',
        partner: '合伙人',
        agentIntro: '由主站管理员启用，沿用主站商品目录。',
        agentSignIn: '登录代理账号',
        partnerIntro: '独立品牌、独立收款，打造自己的商城',
        setup: '一次性搭建',
        partnerBadge: '货款直接进入你自己的账户',
        agentFeatures: ['专属注册链接', '为名下客户设置商品售价', '主站调价站内通知'],
        partnerFeatures: [
            '独立商城与管理后台，用你自己的品牌',
            '人民币商户收款配置协助',
            '赠送一个可用域名',
            '赠送首月服务器',
            '接入卡密兑换站，客户自助充值',
            '享代理拿货价',
            '一对一部署，1–2 天交付'
        ],
        purchase: '购买接口即将开放',
        purchaseNote: '价格与方案暂为展示',
        compare: '代理和合伙人有什么不同',
        comparison: [
            ['收款', '主站统一管理', '直接进入自己的账户'],
            ['店铺', '共用主站商城', '独立商城与后台'],
            ['品牌', '主站品牌', '完全自有品牌'],
            ['服务器', '不需要', '赠送首月服务器'],
            ['交付', '管理员启用', '一对一部署，1–2 天'],
            ['费用', '联系管理员', <><span className="money">¥888</span>，一次性</>],
            ['适合', '刚起步，想先试试', '有稳定客源，想做大']
        ] as const,
        steps: '开通流程',
        stepItems: [
            ['选择合作方案', '对比代理与合伙人，选择适合自己的方式。'],
            ['联系管理员', '验证邮箱后，由主站管理员启用代理权限。'],
            ['设置售价并分享链接', '在后台保存专属售价，复制邀请链接给客户。']
        ],
        faq: '常见问题',
        faqs: [
            ['代理可以设置什么价格？', '可以为自己的客户定价，最低售价等于当前主站价。'],
            ['合伙人需要自己准备什么？', '需要准备品牌信息和收款配置，具体要求将在开通时公布。'],
            ['可以发展下级代理吗？', '平台只开放一级代理，代理可以邀请客户注册。'],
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
        intro: 'Invite customers through your link and manage their prices on the main store.',
        heroButton: 'Explore reseller plans',
        learn: 'Explore partnership',
        perks: ['Direct supply', 'Automatic delivery', 'After-sales support'],
        choose: 'Choose how to work together',
        chooseIntro: 'Start as a reseller, or build a store with your own brand as a partner.',
        entry: 'STARTER',
        premium: 'PREMIUM',
        agent: 'Reseller',
        partner: 'Partner',
        agentIntro: 'Activated by a store administrator, with access to the main store catalog.',
        agentSignIn: 'Sign in as an agent',
        partnerIntro: 'Your own brand, storefront and payment account.',
        setup: 'one-time setup',
        partnerBadge: 'Payments go directly to your account',
        agentFeatures: ['Personal registration link', 'Set prices for your own customers', 'In-app notices when main store prices change'],
        partnerFeatures: [
            'Independent storefront and admin under your brand',
            'RMB merchant payment setup support',
            'A domain included',
            'First month of hosting included',
            'Redemption site for customer self-service',
            'Reseller pricing',
            'Personal setup in 1–2 days'
        ],
        purchase: 'Purchasing coming soon',
        purchaseNote: 'Plans and prices shown as examples',
        compare: 'Reseller or partner?',
        comparison: [
            ['Payments', 'Managed by the main store', 'Directly to your account'],
            ['Store', 'Shared main store', 'Independent store and admin'],
            ['Brand', 'Main store brand', 'Your own brand'],
            ['Hosting', 'Not needed', 'First month included'],
            ['Delivery', 'Enabled by an administrator', 'Personal setup in 1–2 days'],
            ['Cost', 'Contact the administrator', <><span className="money">¥888</span>, one-time</>],
            ['Best for', 'Getting started', 'Growing an established business']
        ] as const,
        steps: 'How to get started',
        stepItems: [
            ['Choose a plan', 'Compare the reseller and partner options.'],
            ['Contact the administrator', 'Verify your email before the store administrator enables your agent account.'],
            ['Set prices and share your link', 'Save customer prices in the admin panel and copy your invitation link.']
        ],
        faq: 'Frequently asked questions',
        faqs: [
            ['What prices can I set?', 'You can set customer prices at or above the current main store price.'],
            ['What does a partner need?', 'Prepare your brand details and payment information. Requirements will be published at activation.'],
            ['Can I recruit sub-resellers?', 'The program has one level. Agents may invite customers to register.'],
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
                <div className="partner-hero-actions button-pair">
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
                        <ul>
                            {t.agentFeatures.map((item) => (
                                <li key={item}>
                                    <Check />
                                    {item}
                                </li>
                            ))}
                        </ul>
                        <a className="partner-button blue" href="/auth">{t.agentSignIn}</a>
                    </article>
                    <article className="partner-plan premium">
                        <span className="plan-badge">
                            <Crown />
                            {t.premium}
                        </span>
                        <h3>{t.partner}</h3>
                        <p>{t.partnerIntro}</p>
                        <div className="plan-price">
                            <span className="money">¥888</span> <small>{t.setup}</small>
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
