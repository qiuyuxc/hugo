/*!
 * Twikoo client from qiuyuxc/twikoo commit d1a31e486ac249ddacc229a747967a3d9a560af8, Actions run 48249995557.
 *
 * MIT License
 *
 * Copyright (c) 2020-present iMaeGoo
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import * as bundled from '../../vendor/twikoo.min.js';

// The bundler can expose the UMD exports as a module. The standalone script uses globalThis.
const globalClient = (globalThis as { twikoo?: typeof import('twikoo') }).twikoo;
const clientInit = bundled.init ?? bundled.default?.init ?? globalClient?.init;
if (typeof clientInit !== 'function') throw new Error('Twikoo client is missing init');

export const init = clientInit;
