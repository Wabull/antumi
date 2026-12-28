import { backdropCssVariables, resolveActiveBackdrop, type BackdropSettings } from '../backdrops'
import { canManageWallpaper } from '../desktop-bridge'
import { usePreferences } from '../preferences'

// A sibling of the scroller so the image stays put and the list keeps its own mask and scroll range.
export function ChatBackdrop({ preview }: { preview?: BackdropSettings }) {
  const settings = usePreferences((s) => preview ?? (s.backdropScope === 'chat' ? s : null))
  if (settings?.backdropScope !== 'chat' || (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-window'))) return null
  const supported = canManageWallpaper()
  const active = resolveActiveBackdrop(settings, supported)
  if (active.kind === 'none') return null
  return <div className="chat-backdrop" aria-hidden="true" data-chat-backdrop={active.kind === 'preset' ? active.preset : 'custom'} style={backdropCssVariables(settings, supported)} />
}
