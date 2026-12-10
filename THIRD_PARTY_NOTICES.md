# Third-party notices

## jarvis-hud

The visual logic of the office preview sphere (`src/app/office-preview/page.tsx`)
is derived from the open-source project **jarvis-hud** by Mohammad Hadi Javidi:

- Source: https://github.com/mohammadhadijavidi/jarvis-hud
- License: MIT
- Copyright (c) 2026 Mohammad Hadi Javidi

The MIT license text as published with that project:

```
MIT License

Copyright (c) 2026 Mohammad Hadi Javidi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Only the idea of the mic-reactive neural sphere was reused. The code in this
repository is an independent reimplementation in the existing application
stack (Next.js + React + canvas 2D); no jarvis-hud source file was copied.

## Cubicle

The pixel-office look of `src/app/office-pixel/page.tsx` is inspired by **Cubicle**:

- Source: https://github.com/caglarutkuguler/cubicle
- License: MIT
- Copyright (c) 2026 Çağlar Utku Güler

No Cubicle source file was copied. The page is an independent implementation in
this application's stack; the desk layout, the per-employee progress line and the
"waiting for your approval" card are our own React components fed by our own API.

## Pixel Office

The two interaction ideas used in the same page (a progress line under every
employee, and an approval card with accept/reject) are taken from Pixel Office by
caglarutkuguler (MIT). Ideas only; no code copied.
