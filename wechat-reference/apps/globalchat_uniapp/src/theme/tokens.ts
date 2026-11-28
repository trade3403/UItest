import tokens from '../../../../design/uniapp-chat-home/tokens.json'

export type Theme = keyof typeof tokens.palette

export const palette = tokens.palette
export const sharedStyles = {
  '--font-family': tokens.type.family.replace('sans-serif', 'Arial, Noto Sans CJK SC, sans-serif'),
  '--title-size': tokens.type.title + 'px',
  '--row-title-size': tokens.type.rowTitle + 'px',
  '--secondary-size': tokens.type.secondary + 'px',
  '--tiny-size': tokens.type.tiny + 'px',
  '--status-height': tokens.layout.statusBarHeight + 'px',
  '--toolbar-height': tokens.layout.toolbarHeight + 'px',
  '--tile-radius': tokens.shape.tile + 'px',
  '--pinned-height': tokens.layout.pinnedHeight + 'px',
  '--row-height': tokens.layout.chatRowHeight + 'px',
  '--avatar-size': tokens.layout.chatAvatarSize + 'px',
  '--home-height': tokens.layout.homeIndicatorHeight + 'px',
  '--max-width': tokens.responsive.maximumPhoneWidth + 'px',
}
