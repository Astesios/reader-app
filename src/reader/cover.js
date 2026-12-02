/** 封面渐变调色板（对应设计稿六本书的色系） */
export const COVER_PALETTE = [
  'linear-gradient(158deg, #4a5f52 0%, #6f8a76 50%, #9cb09a 100%)',
  'linear-gradient(158deg, #6f4634 0%, #a4714f 46%, #c08a63 100%)',
  'linear-gradient(158deg, #2e4a3e 0%, #496b58 48%, #7c9a7c 100%)',
  'linear-gradient(158deg, #37415c 0%, #5d6a84 46%, #96a0b0 100%)',
  'linear-gradient(158deg, #53405f 0%, #6f5680 46%, #9c81a8 100%)',
  'linear-gradient(158deg, #47543d 0%, #6c7a55 48%, #99a473 100%)'
]

export function pickCover(seed = '') {
  let h = 0
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return COVER_PALETTE[h % COVER_PALETTE.length]
}
