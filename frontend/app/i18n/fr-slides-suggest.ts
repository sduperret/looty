export default {
  slides: {
    outline: {
      menu: 'Coller un plan…', title: 'Diapositives à partir d’un plan', label: 'Plan',
      hint: 'Une diapositive par titre (# ou ##), ou par ligne sans retrait dans un texte brut. Les lignes retirées ou à puce deviennent les points. Looty choisit une disposition pour chaque diapositive et ajuste la taille du texte. Rien ne quitte votre appareil.',
      placeholder: '# Titre de l’exposé\nUn sous-titre\n\n# Trois objectifs\n- Apprendre\n- Construire\n- Partager\n\n# Une citation\n> L’imagination est plus importante que le savoir.\n\n— Einstein',
      create: 'Créer les diapositives', cancel: 'Annuler',
    },
    suggest: {
      title: 'Suggestions', panel: 'Suggestions de disposition et d’alignement', show: 'Suggérer', hide: 'Masquer', enable: 'Proposer des suggestions de disposition et d’alignement',
      off: 'Les suggestions sont désactivées pour vous. Activez-les pour recevoir, à la demande, des idées de disposition et d’alignement pour une diapositive.',
      none: 'Rien à suggérer pour cette diapositive.', apply: 'Appliquer', applied: 'Suggestion appliquée. Vous pouvez l’annuler.',
      layout: 'Utiliser la disposition « {name} » pour cette diapositive.',
      fit: 'Ce texte déborde de sa boîte. Le réduire de {from} à {size} pour qu’il tienne.',
      reset: { one: 'Remettre la zone de texte ou d’image déplacée là où la disposition la place.', other: 'Remettre les zones de texte et d’image déplacées là où la disposition les place.' },
      align: {
        left: { one: 'Aligner les bords gauches.', other: 'Aligner les bords gauches de {count} éléments.' },
        right: { one: 'Aligner les bords droits.', other: 'Aligner les bords droits de {count} éléments.' },
        top: { one: 'Aligner les bords supérieurs.', other: 'Aligner les bords supérieurs de {count} éléments.' },
        bottom: { one: 'Aligner les bords inférieurs.', other: 'Aligner les bords inférieurs de {count} éléments.' },
        middle: { one: 'Le centrer verticalement.', other: 'Centrer {count} éléments verticalement sur une même ligne.' },
      },
      distribute: {
        x: { one: 'Les espacer régulièrement.', other: 'Espacer {count} éléments régulièrement sur la largeur.' },
        y: { one: 'Les espacer régulièrement.', other: 'Espacer {count} éléments régulièrement sur la hauteur.' },
      },
    },
  },
}
