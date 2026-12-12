import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { config } from '../config'

/** تجزئة كلمات المرور بـ scrypt: scrypt$logN$r$p$salt$hash (Base64). */

const R = 8
const P = 1
const KEY_LENGTH = 32

function scrypt(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  const options: ScryptOptions = { N: 2 ** logN, r, p, maxmem: 256 * 1024 * 1024 }
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, KEY_LENGTH, options, (err, key) => (err ? reject(err) : resolve(key))),
  )
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, config.scryptLogN, R, P)
  return `scrypt$${config.scryptLogN}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`
}

export interface VerifyResult {
  ok: boolean
  /** صحيحة لكن بكلفة أقل من الحالية: تُعاد تجزئتها. */
  rehash: boolean
}

export async function verifyPassword(password: string, stored: string): Promise<VerifyResult> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return { ok: false, rehash: false }
  const [, logN, r, p, salt, hash] = parts
  const expected = Buffer.from(hash, 'base64')
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), Number(logN), Number(r), Number(p))
  const ok = actual.length === expected.length && timingSafeEqual(actual, expected)
  return { ok, rehash: ok && Number(logN) < config.scryptLogN }
}

let dummy: Promise<string> | undefined

/** يُتحقق منها عند عدم وجود المستخدم كي يتساوى زمن الاستجابة. */
export async function verifyDummy(password: string): Promise<void> {
  dummy ??= hashPassword(randomBytes(16).toString('hex'))
  await verifyPassword(password, await dummy)
}
