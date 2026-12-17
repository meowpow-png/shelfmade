declare global {
  // noinspection JSUnusedGlobalSymbols
  interface Window {
    __SHELFMADE_CSS_RELOADS_HANDLED__?: number
    __SHELFMADE_CSS_CHANGES_RECEIVED__?: number
    __SHELFMADE_MOUNT_PUSHES_SETTLED__?: number
    __SHELFMADE_CHAPTER_REPAGINATIONS__?: Record<string, number>
  }
}

export {}
