import { BadRequestException, ConflictException, ForbiddenException, UnauthorizedException, ServiceUnavailableException } from '@nestjs/common'
import { createHash, createHmac, createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Prisma, PrismaClient, Role } from '../generated/prisma'

export const db = new PrismaClient()
export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export const token = () => randomBytes(32).toString('hex')
export const unique = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
export const derive = promisify(scrypt)

export function input(value: unknown, min = 1, max = 128): string {
    if (typeof value !== 'string' || value.length < min || value.length > max) throw new BadRequestException('Invalid input')
    return value
}

export function compare(a: string, b: string) {
    const left = Buffer.from(a)
    const right = Buffer.from(b)
    return left.length === right.length && timingSafeEqual(left, right)
}

export async function verifyPassword(hash: string, password: unknown) {
    const [salt, expected] = hash.split(':')
    const actual = await derive(input(password, 1, 128), salt, 64) as Buffer
    if (!compare(actual.toString('hex'), expected)) throw new ForbiddenException()
}

export function effectiveRole(user: { email: string; role: Role; emailVerifiedAt: Date | null; agentId: string | null }): Role {
    const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase()
    if (adminEmail && user.email === adminEmail && user.emailVerifiedAt && !user.agentId && user.role !== 'AGENT') return 'SUPER_ADMIN'
    return user.role === 'SUPER_ADMIN' ? 'CUSTOMER' : user.role
}

export async function session(cookie?: string) {
    const secret = cookie
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => /^dayu_session=[a-f0-9]{64}$/.test(part))
        ?.slice(13)
    if (!secret) throw new UnauthorizedException()
    const row = await db.session.findUnique({ where: { tokenHash: digest(secret) }, include: { user: true } })
    if (!row || row.expiresAt <= new Date()) throw new UnauthorizedException()
    return { ...row, user: { ...row.user, role: effectiveRole(row.user) } }
}

export async function requireRole(cookie: string | undefined, role: Role) {
    const { user } = await session(cookie)
    if (user.role !== role) throw new ForbiddenException()
    return user
}

export function amount(value: unknown, scale = 2, maxIntegralDigits = 12) {
    if (typeof value !== 'string' && typeof value !== 'number') throw new BadRequestException('Invalid amount')
    const text = String(value)
    if (!/^\d+(\.\d{1,6})?$/.test(text) || text.split('.')[0].length > maxIntegralDigits) throw new BadRequestException('Invalid amount')
    const result = new Prisma.Decimal(text)
    if (!result.gt(0) || result.decimalPlaces() > scale || (typeof value === 'number' && result.times(10 ** scale).gt(Number.MAX_SAFE_INTEGER))) {
        throw new BadRequestException('Invalid amount')
    }
    return result
}

export function procurementBudget(quote: { total: Prisma.Decimal; rewardKind?: string | null; rewardAmount?: Prisma.Decimal | null }) {
    return quote.total.minus(quote.rewardKind === 'AGENT' ? quote.rewardAmount ?? 0 : 0)
}

export function conflict(): never {
    throw new ConflictException('Conflicting request or order state')
}

type EncryptionPurpose = 'delivery' | 'payout' | 'quote' | 'product-batch'

function encryptionKey(purpose: EncryptionPurpose) {
    const { DELIVERY_KEY: delivery, PAYOUT_KEY: payout } = process.env
    const key = purpose === 'delivery' ? delivery : purpose === 'payout' ? payout || delivery : delivery || payout
    if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new ServiceUnavailableException('Encryption is not configured')
    const bytes = Buffer.from(key, 'hex')
    return purpose === 'quote' || purpose === 'product-batch'
        ? createHmac('sha256', bytes).update('dayu-' + purpose + '-v1').digest() : bytes
}

export function encryptDelivery(value: string, purpose: EncryptionPurpose = 'delivery') {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(purpose), nonce)
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return [nonce, cipher.getAuthTag(), encrypted].map((part) => part.toString('hex')).join(':')
}

export function decryptDelivery(value: string, purpose: EncryptionPurpose = 'delivery') {
    const [nonce, tag, encrypted] = value.split(':').map((part) => Buffer.from(part, 'hex'))
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(purpose), nonce)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}
