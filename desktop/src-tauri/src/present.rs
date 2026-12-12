//! Présentation sur deux écrans : choix des moniteurs (logique pure, testée) pour la fenêtre du public
//! (plein écran sur le second écran) et la vue présentateur (écran de la fenêtre principale).

/// Rectangle d'un moniteur, en pixels physiques.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Mon {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    /// Moniteur de la vue présentateur.
    pub presenter: usize,
    /// Moniteur du public ; `None` quand il n'y a qu'un écran (repli : même écran, en fenêtre).
    pub audience: Option<usize>,
}

/// Moniteur qui contient le point (x, y) ; à défaut, le plus proche de ce point.
pub fn monitor_at(mons: &[Mon], x: i32, y: i32) -> Option<usize> {
    let dist = |m: &Mon| {
        let dx = (m.x - x).max(0).max(x - (m.x + m.w as i32 - 1)) as i64;
        let dy = (m.y - y).max(0).max(y - (m.y + m.h as i32 - 1)) as i64;
        dx * dx + dy * dy
    };
    mons.iter().enumerate().min_by_key(|(_, m)| dist(m)).map(|(i, _)| i)
}

/// `current` : moniteur de la fenêtre principale (le présentateur y reste) ; `primary` : moniteur principal
/// du système, utilisé si `current` est inconnu. Le public prend l'autre écran le plus proche à droite de
/// celui du présentateur (ordre horizontal stable), sinon le premier autre écran.
pub fn plan(mons: &[Mon], current: Option<usize>, primary: Option<usize>) -> Option<Plan> {
    if mons.is_empty() {
        return None;
    }
    let presenter = current.or(primary).filter(|i| *i < mons.len()).unwrap_or(0);
    let mut others: Vec<usize> = (0..mons.len()).filter(|i| *i != presenter).collect();
    others.sort_by_key(|i| (mons[*i].x, mons[*i].y));
    let p = mons[presenter];
    let audience = others.iter().copied().find(|i| mons[*i].x >= p.x).or_else(|| others.first().copied());
    Some(Plan { presenter, audience })
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn m(x: i32, y: i32, w: u32, h: u32) -> Mon {
        Mon { x, y, w, h }
    }

    #[test]
    fn one_screen_falls_back_to_the_same_screen() {
        assert_eq!(plan(&[m(0, 0, 1920, 1080)], Some(0), Some(0)), Some(Plan { presenter: 0, audience: None }));
    }

    #[test]
    fn no_monitor_gives_no_plan() {
        assert_eq!(plan(&[], None, None), None);
    }

    #[test]
    fn audience_goes_to_the_other_screen() {
        let mons = [m(0, 0, 1920, 1080), m(1920, 0, 1920, 1080)];
        assert_eq!(plan(&mons, Some(0), Some(0)), Some(Plan { presenter: 0, audience: Some(1) }));
        assert_eq!(plan(&mons, Some(1), Some(0)), Some(Plan { presenter: 1, audience: Some(0) }));
    }

    #[test]
    fn unknown_current_uses_primary() {
        let mons = [m(1920, 0, 1920, 1080), m(0, 0, 1920, 1080)];
        assert_eq!(plan(&mons, None, Some(1)), Some(Plan { presenter: 1, audience: Some(0) }));
        assert_eq!(plan(&mons, None, None), Some(Plan { presenter: 0, audience: Some(1) }));
    }

    #[test]
    fn three_screens_pick_the_next_one_to_the_right() {
        let mons = [m(0, 0, 1920, 1080), m(1920, 0, 1920, 1080), m(3840, 0, 1920, 1080)];
        assert_eq!(plan(&mons, Some(1), None).unwrap().audience, Some(2));
        assert_eq!(plan(&mons, Some(2), None).unwrap().audience, Some(0));
    }

    #[test]
    fn monitor_at_finds_or_approximates() {
        let mons = [m(0, 0, 1920, 1080), m(1920, 0, 1280, 720)];
        assert_eq!(monitor_at(&mons, 100, 100), Some(0));
        assert_eq!(monitor_at(&mons, 2000, 10), Some(1));
        assert_eq!(monitor_at(&mons, 5000, 10), Some(1));
        assert_eq!(monitor_at(&[], 0, 0), None);
    }
}
