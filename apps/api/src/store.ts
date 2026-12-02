import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common'
import { createHash, createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Prisma, PrismaClient } from '../generated/prisma'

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

export async function session(cookie?: string) {
    const secret = cookie
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => /^dayu_session=[a-f0-9]{64}$/.test(part))
        ?.slice(13)
    if (!secret) throw new UnauthorizedException()
    const row = await db.session.findUnique({ where: { tokenHash: digest(secret) }, include: { user: true } })
    if (!row || row.expiresAt <= new Date()) throw new UnauthorizedException()
    return row
}

export function operators(): Array<[string, string]> {
    const value = process.env.SHOP_OPERATORS
    if (!value) return []
    const entries = JSON.parse(value)
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('SHOP_OPERATORS must map operator names to unique keys')
    const result = Object.entries(entries)
    if (
        !result.every(([name, key]) => /^[a-zA-Z0-9_-]{1,64}$/.test(name) && typeof key === 'string' && /^[a-f0-9]{64}$/.test(key)) ||
        new Set(result.map(([, key]) => key)).size !== result.length
    )
        throw new Error('Invalid SHOP_OPERATORS names or keys')
    return result as Array<[string, string]>
}

export function admin(key?: string) {
    if (key) {
        const operator = operators().find(([, secret]) => compare(key, secret))
        if (operator) return operator[0]
        if (process.env.NODE_ENV !== 'production' && process.env.ADMIN_KEY && compare(key, process.env.ADMIN_KEY)) return 'local-admin'
    }
    throw new UnauthorizedException()
}

export function amount(value: unknown, scale = 2) {
    if (!['string', 'number'].includes(typeof value) || !/^\d{1,12}(\.\d{1,6})?$/.test(String(value))) throw new BadRequestException('Invalid amount')
    const result = new Prisma.Decimal(String(value))
    if (!result.gt(0) || result.decimalPlaces() > scale) throw new BadRequestException('Invalid amount')
    return result
}

export function conflict(): never {
    throw new ConflictException('Conflicting request or order state')
}

function deliveryKey() {
    const key = process.env.DELIVERY_KEY ?? ''
    if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('DELIVERY_KEY must be a 32-byte hex key')
    return Buffer.from(key, 'hex')
}

export function encryptDelivery(value: string) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', deliveryKey(), nonce)
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return [nonce, cipher.getAuthTag(), encrypted].map((part) => part.toString('hex')).join(':')
}

export function decryptDelivery(value: string) {
    const [nonce, tag, encrypted] = value.split(':').map((part) => Buffer.from(part, 'hex'))
    const decipher = createDecipheriv('aes-256-gcm', deliveryKey(), nonce)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}
