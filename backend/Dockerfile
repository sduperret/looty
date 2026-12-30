# Numéro de version neutralisé : sinon chaque nouvelle version invaliderait la couche des dépendances ci-dessous.
FROM rust:slim-trixie AS manifest
WORKDIR /m
COPY Cargo.toml Cargo.lock ./
RUN sed -i 's/\r$//; /^name = "backend"$/{n;s/^version = .*/version = "0.0.0"/}' Cargo.toml Cargo.lock \
 && [ "$(grep -c '^version = "0.0.0"$' Cargo.toml)" = 1 ] && [ "$(grep -A1 '^name = "backend"$' Cargo.lock | tail -1)" = 'version = "0.0.0"' ]

FROM rust:slim-trixie AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y pkg-config libssl-dev
# Essai d'une branche, sans l'optimisation des images publiées : docker build --build-arg CARGO_PROFILE=quick
ARG CARGO_PROFILE=release
# Dépendances d'abord (couche en cache tant qu'elles ne changent pas) : seul le code du serveur
# est recompilé à chaque commit. La crate factice est nettoyée (cargo clean -p, indépendant de l'organisation de target/) pour que cargo reconstruise le vrai code.
COPY --from=manifest /m/ ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
 && cargo build --profile "$CARGO_PROFILE" --locked \
 && cargo clean --profile "$CARGO_PROFILE" -p backend \
 && rm -rf src
COPY . .
# Seule la compilation incrémentale (profil quick) est gardée d'un build à l'autre : cargo recompile toujours la crate,
# un binaire périmé ne peut donc pas être repris. Un sous-dossier par version : les anciens sont retirés.
RUN --mount=type=cache,id=looty-backend-incremental,target=/incremental,sharing=locked \
    if [ "$CARGO_PROFILE" != release ]; then \
      find /incremental -mindepth 1 -maxdepth 1 -mtime +3 -exec rm -rf {} + ; \
      rm -rf "target/$CARGO_PROFILE/incremental" && ln -s /incremental "target/$CARGO_PROFILE/incremental"; \
    fi \
 && cargo build --profile "$CARGO_PROFILE" --locked \
 && cp "target/$CARGO_PROFILE/backend" /backend

FROM debian:trixie-slim
WORKDIR /app
# Compilation des projets LaTeX sur le serveur (TeX Live, ~1 Go).
# xz-utils : `tlmgr --usermode` ajoute les paquets manquants dans uploads/latex (ADR 0025).
# texlive-font-utils et ghostscript : epstopdf convertit les images EPS avant la compilation (pas de shell escape).
# Image plus légère sans : docker build --build-arg WITH_LATEX=0
# fonts-dejavu-core : les textes d'un dessin rendu en image pour un client MCP (sans police, ils disparaissent).
ARG WITH_LATEX=1
RUN apt-get update && apt-get install -y --no-install-recommends libssl3t64 ca-certificates fonts-dejavu-core \
 && if [ "$WITH_LATEX" = "1" ]; then apt-get install -y --no-install-recommends \
      texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended \
      texlive-lang-french texlive-lang-english texlive-xetex texlive-luatex texlive-bibtex-extra texlive-science texlive-pictures biber lmodern \
      xz-utils texlive-font-utils ghostscript; fi \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /backend /app/backend
# `docker compose exec backend looty doctor` : diagnostic de l'installation.
RUN ln -s /app/backend /usr/local/bin/looty
# Les outils TeX traitent des fichiers de membres : le serveur les lance sous cet utilisateur, sans accès à ses secrets (src/latex.rs).
RUN useradd --system --uid 10002 --user-group --no-create-home --shell /usr/sbin/nologin latex
ENV LATEX_UID=10002
EXPOSE 8080
CMD ["/app/backend"]
