import { resolve } from 'node:path'

// One hop up only holds because this file lives directly under src/, never move it deeper
export const PACKAGE_ROOT = resolve(__dirname, '..')
