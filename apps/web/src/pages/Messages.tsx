import { Heading, useServiceText } from '../components/ServicePieces'

export function Messages() {
    const { locale } = useServiceText()
    const zh = locale === 'zh'
    return <Heading title={zh ? '消息' : 'Messages'} intro={zh ? '站内消息暂未开通。' : 'Shop messaging is currently unavailable.'} />
}
