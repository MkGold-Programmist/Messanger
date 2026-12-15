// Каталог фонов чата. Узорные фоны — SVG-маски из /public/wallpapers.
export const WALLPAPERS = [
  { id: 'doodles', label: 'Каракули', src: '/wallpapers/doodles.svg', size: '360px' },
  { id: 'citadel', label: 'Крепость', src: '/wallpapers/citadel.svg', size: '1300px auto', position: 'bottom center', repeat: 'repeat-x', opacity: 0.55 },
  { id: 'topo', label: 'Рельеф', src: '/wallpapers/topo.svg', size: '480px' },
  { id: 'constellation', label: 'Созвездия', src: '/wallpapers/constellation.svg', size: '420px' },
  { id: 'honeycomb', label: 'Соты', src: '/wallpapers/honeycomb.svg', size: '76px auto' },
  { id: 'waves', label: 'Волны', src: '/wallpapers/waves.svg', size: '160px 40px' },
  { id: 'hatch', label: 'Штрих', css: 'wallpaper-hatch' },
  { id: 'plain', label: 'Без узора', css: 'wallpaper-plain' },
  { id: 'silk', label: 'Шёлк', css: 'wallpaper-silk' },
  { id: 'linen', label: 'Лён', css: 'wallpaper-linen' },
  { id: 'ripple', label: 'Отражение', css: 'wallpaper-ripple' },
  { id: 'gridfine', label: 'Архитектура', css: 'wallpaper-gridfine' },
]

export const findWallpaper = (id) => WALLPAPERS.find((w) => w.id === (id === 'blueprint' ? 'hatch' : id)) || WALLPAPERS[0]
