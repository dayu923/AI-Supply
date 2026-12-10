import { useEffect } from 'react'
import { App } from 'antd'

const messages: Record<string, string> = {
    'The API server outbound IP is not on the supplier allowlist': '上游拒绝了请求，请将 API 服务的出口 IP 添加到上游商户白名单。',
    'Upstream request could not be confirmed': '暂时无法确认上游响应，请稍后重试。',
    'Unexpected upstream catalog format': '上游返回的目录为空或格式异常，现有目录已保留。',
    'Invalid amount': '请先设置有效的零售价。',
    'Product is unpublished upstream': '上游已下架该商品。',
    'Retail price is below the current upstream cost': '零售价低于上游实时成本。',
    'Option price is below the current upstream cost': '有渠道的售价低于上游实时成本。',
    'Required product options are unsupported': '商品包含暂不支持的必填规格。',
    'Conflicting request or order state': '商品状态已变化，请刷新后重试。'
}

export function useAdminErrorToast(error: Error | null, chinese: boolean) {
    const { message } = App.useApp()
    const content = error && (chinese ? messages[error.message] ?? error.message : error.message)
    useEffect(() => {
        if (content) void message.error({ key: content, content })
    }, [content, error, message])
}
