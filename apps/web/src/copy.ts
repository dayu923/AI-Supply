export const zh = {
  pageTitle: 'DAYU.AI · 数字商品',
  description: '浏览数字商品，查看价格、库存与支付方式。',
  home: '首页', nav: '主导航', explore: '商品目录', orders: '查订单', messages: '消息', account: '账户', partners: '代理合作', quickLinks: '快速链接', contactUs: '联系我们', contactLink: '联系方式待公布', signIn: '登录 / 注册', menu: '菜单', closeMenu: '关闭菜单',
  eyebrow: 'DAYU.AI / 数字商品', heroFirst: '查找商品，', heroSecond: '了解价格与库存。',
  heroBody: '按分类浏览商品，进入商品页查看库存、报价和可用支付方式。',
  heroExplore: '浏览商品',
  heroPerks: ['清晰价格', '实时库存', '便捷查询'],
  catalogKicker: '商品中心', catalogFirst: '商品目录', catalogBody: '选择分类，查看当前商品与价格。',
  searchProducts: '搜索当前分类商品', searchEmpty: '没有匹配的商品', searchEmptyDetail: '试试其他关键词或切换分类。',
  loadingCategories: '正在加载分类…', categoriesError: '分类暂时无法加载', categoriesErrorDetail: '请检查网络连接后重试。', categoriesEmpty: '暂无分类', categoriesEmptyDetail: '请稍后再来。', retry: '重新加载',
  categoriesLabel: '商品分类', sourceNames: '分类和商品名称以商家发布内容为准。', productsCount: (n: number) => `${n} 件商品`, loadingProducts: '正在加载商品', productsError: '商品暂时无法加载', productsErrorDetail: '这组商品暂时不可用，请稍后重试。', productsEmpty: '这个分类还没有商品', productsEmptyDetail: '试试上方的其他分类。', digitalProduct: '数字商品', priceLabel: '价格', viewProduct: '查看详情', productNotice: (name: string) => `查看${name}的商品信息`,
  footerText: '数字商品与订单查询', backToTop: '回到顶部', footerTag: '商品 · 订单 · 账户',
}

export const en: typeof zh = {
  pageTitle: 'DAYU.AI · Digital products',
  description: 'Browse digital products, prices, stock, and available payment methods.',
  home: 'Home', nav: 'Main navigation', explore: 'Products', orders: 'Orders', messages: 'Messages', account: 'Account', partners: 'Partners', quickLinks: 'Quick links', contactUs: 'Contact us', contactLink: 'Contact details coming soon', signIn: 'Sign in', menu: 'Menu', closeMenu: 'Close menu',
  eyebrow: 'DAYU.AI / DIGITAL GOODS', heroFirst: 'Find products.', heroSecond: 'Check prices and stock.',
  heroBody: 'Browse by category, then open a product to check stock, quotes, and available payment methods.',
  heroExplore: 'Browse products',
  heroPerks: ['Clear pricing', 'Live stock', 'Easy lookup'],
  catalogKicker: 'PRODUCT CENTER', catalogFirst: 'Product catalog', catalogBody: 'Choose a category to see current products and prices.',
  searchProducts: 'Search this category', searchEmpty: 'No matching products', searchEmptyDetail: 'Try another keyword or category.',
  loadingCategories: 'Loading categories…', categoriesError: 'Could not load categories', categoriesErrorDetail: 'Check your connection and try again.', categoriesEmpty: 'No categories yet', categoriesEmptyDetail: 'Please check back later.', retry: 'Try again',
  categoriesLabel: 'Product categories', sourceNames: 'Category and product names are shown as provided by the seller.', productsCount: (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`, loadingProducts: 'Loading products', productsError: 'Could not load products', productsErrorDetail: 'This selection is unavailable right now. Please try again.', productsEmpty: 'No products in this category', productsEmptyDetail: 'Try another category above.', digitalProduct: 'Digital product', priceLabel: 'Price', viewProduct: 'View details', productNotice: (name: string) => `View product information for ${name}`,
  footerText: 'Digital products and order lookup', backToTop: 'Back to top', footerTag: 'Products · Orders · Account',
}
