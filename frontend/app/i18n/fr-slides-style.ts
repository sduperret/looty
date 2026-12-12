export default {
  slides: {
    bg: {
      slideScope: 'Cette diapositive', deckScope: 'Toutes les diapositives', deckTitle: 'Arrière-plan de toutes les diapositives',
      deckHint: 'Une diapositive qui a son propre arrière-plan le garde.',
      inherit: 'Comme toutes les diapositives', themeBackground: 'Arrière-plan du thème',
      kind: { label: "Type d'arrière-plan", color: 'Couleur', gradient: 'Dégradé', image: 'Image' },
      from: 'De', to: 'À', angle: 'Angle',
      choose: 'Choisir une image', change: "Changer l'image", remove: "Retirer l'image", current: 'Image : {name}',
      imageHint: "L'image couvre toute la diapositive et est recadrée pour la remplir.", imageTitle: "Image d'arrière-plan",
    },
    themeColors: { theme: 'Thème', palette: 'Palette', accent: 'Accent', surface: 'Surface' },
    fontThemeGroup: 'Polices du thème', fontThemeRole: { body: 'Texte', display: 'Titres', mono: 'Code' },
    fx: {
      title: 'Effets', shadow: 'Ombre', shadowColor: "Couleur de l'ombre",
      shadows: { none: 'Aucune', soft: 'Douce', medium: 'Moyenne', hard: 'Nette' },
      gradient: 'Remplissage en dégradé', gradientSecond: 'Seconde couleur', gradientAngle: 'Angle du dégradé', gradientOff: 'Uni',
      outline: 'Contour du texte', outlineWidth: 'Épaisseur du contour', outlineColor: 'Couleur du contour',
    },
  },
}
