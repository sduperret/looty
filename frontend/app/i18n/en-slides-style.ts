export default {
  slides: {
    bg: {
      slideScope: 'This slide', deckScope: 'All slides', deckTitle: 'Background of all slides',
      deckHint: 'A slide that has its own background keeps it.',
      inherit: 'Same as all slides', themeBackground: 'Theme background',
      kind: { label: 'Background type', color: 'Color', gradient: 'Gradient', image: 'Image' },
      from: 'From', to: 'To', angle: 'Angle',
      choose: 'Choose an image', change: 'Change the image', remove: 'Remove the image', current: 'Image: {name}',
      imageHint: 'The image covers the whole slide and is cropped to fit.', imageTitle: 'Background image',
    },
    themeColors: { theme: 'Theme', palette: 'Palette', accent: 'Accent', surface: 'Surface' },
    fontThemeGroup: 'Theme fonts', fontThemeRole: { body: 'Text', display: 'Titles', mono: 'Code' },
    fx: {
      title: 'Effects', shadow: 'Shadow', shadowColor: 'Shadow color',
      shadows: { none: 'None', soft: 'Soft', medium: 'Medium', hard: 'Hard' },
      gradient: 'Gradient fill', gradientSecond: 'Second color', gradientAngle: 'Gradient angle', gradientOff: 'Solid',
      outline: 'Text outline', outlineWidth: 'Outline width', outlineColor: 'Outline color',
    },
  },
}
