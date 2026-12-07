const { PrismaClient } = require('../generated/prisma')

const db = new PrismaClient()

async function main() {
    const id = process.argv[2]
    if (!id) throw new Error('Pass the verified direct account ID')
    const changed = await db.user.updateMany({
        where: { id, role: 'CUSTOMER', agentId: null, emailVerifiedAt: { not: null }, customers: { none: {} }, agentPrices: { none: {} } },
        data: { role: 'SUPER_ADMIN' }
    })
    if (!changed.count) {
        const existing = await db.user.findUnique({ where: { id }, select: { role: true } })
        if (existing?.role !== 'SUPER_ADMIN') throw new Error('Account must be verified, direct and unaffiliated with an agent')
    }
    console.log('Top-level administrator ready')
}
main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
}).finally(() => db.$disconnect())
