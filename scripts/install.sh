#!/usr/bin/env bash
# CAPlayground server installer for Linux. It runs the server in Docker.
#
#   curl -fsSL https://raw.githubusercontent.com/Chr0mX/CAPlayground/main/scripts/install.sh | sudo bash
#
# It runs the image published by .github/workflows/docker.yml. Building the image here (--build, --source) is for working
# on the code. Options go after "bash -s --". Run with --help for the list. Running it again upgrades an existing installation and
# keeps its settings and data.
set -Eeuo pipefail

REPO="${CAP_REPO:-Chr0mX/CAPlayground}"
DEFAULT_REF="main"
IMAGE_REPO="${CAP_IMAGE_REPO:-ghcr.io/${REPO,,}}"
DEFAULT_DIR="/opt/caplayground"
MARKER=".caplayground-install"
KEEP_BACKUPS=3
HEALTH_SECONDS="${CAP_HEALTH_SECONDS:-180}"

DIR="$DEFAULT_DIR"
DATA_DIR=""
PORT=""
HTTP_PORT=""
HOSTS=""
REF=""
SOURCE=""
IMAGE=""
TAG=""
BUILD=0
ASSUME_YES=0
UNINSTALL=0
PURGE=0
TMP=""

usage() {
  cat <<EOF
CAPlayground server installer

Usage: install.sh [options]

  --host NAMES      address or names people use to reach this server, comma separated
                    (default: this machine's network address and name)
  --port N          HTTPS port (default 3443)
  --http-port N     plain port that redirects to HTTPS and serves the certificate (default 3000)
  --dir PATH        where to install (default $DEFAULT_DIR)
  --data-dir PATH   where accounts, projects and wallpapers are kept (default <dir>/data)
  --tag TAG         published image to run: latest (default), a version such as 1.0.0, or sha-<commit>
  --image NAME      another image altogether
  --build           for development: build the image here from the code at --ref
  --source PATH     for development: build the image from a local copy of the repository
  --ref REF         branch, tag or commit for the compose file and --build (default $DEFAULT_REF)
  --yes             do not ask questions
  --uninstall       stop and remove the server; settings and data stay
  --purge           with --uninstall: also delete the installation folder, data included
  -h, --help        this text
EOF
}

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

cleanup() { [[ -z "$TMP" ]] || rm -rf -- "$TMP"; }
unexpected() { printf 'Error: the installer stopped at line %s: %s\n' "$1" "$2" >&2; }

# Questions are read from the terminal: with "curl | bash" the script itself is standard input.
confirm() {
  [[ "$ASSUME_YES" == 1 ]] && return 0
  local answer=""
  { exec 3</dev/tty; } 2>/dev/null || die "$1 There is no terminal to ask on; run again with --yes."
  printf '%s [y/N] ' "$1" >/dev/tty
  read -r answer <&3 || true
  exec 3<&-
  [[ "$answer" == [yY] || "$answer" == [yY][eE][sS] ]]
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --host | --port | --http-port | --dir | --data-dir | --ref | --source | --image | --tag)
        [[ $# -ge 2 && -n "$2" ]] || die "$1 needs a value."
        case "$1" in
          --host) HOSTS="$2" ;;
          --port) PORT="$2" ;;
          --http-port) HTTP_PORT="$2" ;;
          --dir) DIR="$2" ;;
          --data-dir) DATA_DIR="$2" ;;
          --ref) REF="$2" ;;
          --source) SOURCE="$2" ;;
          --image) IMAGE="$2" ;;
          --tag) TAG="$2" ;;
        esac
        shift 2
        ;;
      --build) BUILD=1; shift ;;
      --yes | -y) ASSUME_YES=1; shift ;;
      --uninstall) UNINSTALL=1; shift ;;
      --purge) PURGE=1; shift ;;
      -h | --help) usage; exit 0 ;;
      *) die "unknown option: $1 (see --help)" ;;
    esac
  done
}

check_port_number() {
  [[ "$1" =~ ^[0-9]{1,5}$ ]] && ((10#$1 >= 1 && 10#$1 <= 65535)) || die "not a port number: $1"
}

# A folder this script will own: absolute, nothing a .env line or a volume mapping would misread, not a system folder.
check_folder() {
  local path="$1" what="$2"
  [[ "$path" == /* ]] || die "$what must be an absolute path: $path"
  [[ "$path" =~ ^[A-Za-z0-9_./-]+$ && "$path" != *..* ]] || die "$what may only hold letters, numbers and . _ - /: $path"
  path="${path%/}"
  case "$path" in
    "" | /bin | /boot | /dev | /etc | /home | /lib | /lib64 | /media | /mnt | /opt | /proc | /root | /run | /sbin | /srv | /sys | /tmp | /usr | /var)
      die "$what may not be a system folder: ${1}" ;;
  esac
}

check_args() {
  [[ -z "$PORT" ]] || check_port_number "$PORT"
  [[ -z "$HTTP_PORT" ]] || check_port_number "$HTTP_PORT"
  [[ -z "$HOSTS" || "$HOSTS" =~ ^[A-Za-z0-9.:,-]+$ ]] || die "--host takes names and addresses separated by commas, without spaces."
  [[ -z "$REF" || ( "$REF" =~ ^[A-Za-z0-9._/-]+$ && "$REF" != *..* ) ]] || die "not a branch, tag or commit: $REF"
  [[ -z "$IMAGE" || "$IMAGE" =~ ^[A-Za-z0-9._/:@-]+$ ]] || die "not an image name: $IMAGE"
  [[ -z "$TAG" || "$TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$ ]] || die "not an image tag: $TAG"
  [[ -z "$IMAGE" || -z "$TAG" ]] || die "give either --image or --tag."
  if [[ "$BUILD" == 1 || -n "$SOURCE" ]]; then
    [[ -z "$IMAGE$TAG" ]] || die "either build (--build, --source) or run a published image (--image, --tag)."
  fi
  if [[ -n "$SOURCE" ]]; then
    [[ -d "$SOURCE" ]] || die "no such folder: $SOURCE"
    SOURCE="$(cd "$SOURCE" && pwd)" # kept for upgrades, which may be run from elsewhere
  fi
  check_folder "$DIR" "--dir"
  [[ -z "$DATA_DIR" ]] || check_folder "$DATA_DIR" "--data-dir"
  DIR="${DIR%/}"
  [[ "$PURGE" == 0 || "$UNINSTALL" == 1 ]] || die "--purge is only used with --uninstall."
}

# ---- .env ------------------------------------------------------------------------------------------------------------

get_env() { [[ -f "$DIR/.env" ]] && sed -n "s/^$1=//p" "$DIR/.env" | tail -n 1 || true; }

set_env() {
  local key="$1" value="$2" file="$DIR/.env" tmp
  tmp="$(mktemp "$DIR/.env.XXXXXX")"
  [[ -f "$file" ]] && { grep -v "^$key=" "$file" >"$tmp" || true; }
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  chmod 600 "$tmp"
  mv -f -- "$tmp" "$file"
}

unset_env() {
  [[ -f "$DIR/.env" ]] || return 0
  local tmp
  tmp="$(mktemp "$DIR/.env.XXXXXX")"
  grep -v "^$1=" "$DIR/.env" >"$tmp" || true
  chmod 600 "$tmp"
  mv -f -- "$tmp" "$DIR/.env"
}

# Published images are the normal way and building is for working on the code. The command line decides, else what
# this installation did before.
choose_image() {
  if [[ -n "$SOURCE" ]]; then
    BUILD=1
  elif [[ "$BUILD" == 1 || -n "$IMAGE" ]]; then
    return 0
  elif [[ -n "$TAG" ]]; then
    IMAGE="$IMAGE_REPO:$TAG"
  elif [[ "$(get_env CAP_BUILD)" == 1 ]]; then
    BUILD=1
    SOURCE="$(get_env CAP_BUILD_FROM)"
  else
    IMAGE="$(get_env CAP_IMAGE)"
    IMAGE="${IMAGE:-$IMAGE_REPO:latest}"
  fi
}

# ---- the machine -----------------------------------------------------------------------------------------------------

os_field() { [[ -f /etc/os-release ]] && (. /etc/os-release && printf '%s' "${!1:-}") || true; }

check_machine() {
  [[ "$(uname -s)" == Linux ]] || die "this installer is for Linux."
  [[ "$(id -u)" == 0 ]] || die "run it as root: curl ... | sudo bash"
  local arch
  arch="$(uname -m)"
  case "$arch" in
    x86_64 | amd64 | aarch64 | arm64) ;;
    *) die "unsupported processor: $arch (x86-64 and 64-bit ARM only)." ;;
  esac
  local tool
  for tool in curl tar; do command -v "$tool" >/dev/null || die "$tool is needed and was not found."; done
}

check_room() {
  local need=2 want=3
  if ((BUILD)); then
    need=3 want=5
    if [[ -r /proc/meminfo ]]; then
      local memory
      memory="$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)"
      ((memory >= 900)) || warn "this machine has ${memory} MB of memory; building was only tried with 1 GB or more."
    fi
  fi
  local parent="$DIR" free
  while [[ ! -d "$parent" ]]; do parent="$(dirname "$parent")"; done
  free="$(df -Pk "$parent" | awk 'NR == 2 {print int($4 / 1048576)}')"
  ((free >= need)) || die "only ${free} GB free under $parent; at least $need GB are needed ($want GB recommended)."
  ((free >= want)) || warn "only ${free} GB free under $parent; $want GB are recommended."
}

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

install_docker() {
  local id codename
  id="$(os_field ID)"
  codename="$(os_field UBUNTU_CODENAME)"
  [[ -n "$codename" ]] || codename="$(os_field VERSION_CODENAME)"
  [[ "$id" == debian || "$id" == ubuntu ]] && [[ -n "$codename" ]] ||
    die "Docker is not installed, and this installer only installs it on Debian and Ubuntu. Install Docker Engine with the Compose plugin (https://docs.docker.com/engine/install/) and run this again."
  confirm "Docker is not installed. Install Docker Engine and the Compose plugin from download.docker.com?" || die "Docker is needed."

  step "Installing Docker"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update </dev/null
  apt-get install -y ca-certificates curl </dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$id/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/$id
Suites: $codename
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt-get update </dev/null
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin </dev/null
}

ensure_docker() {
  command -v docker >/dev/null || install_docker
  if ! docker info >/dev/null 2>&1; then
    if command -v systemctl >/dev/null && [[ -d /run/systemd/system ]]; then
      systemctl enable --now docker </dev/null || true
    elif command -v service >/dev/null; then
      service docker start </dev/null || true
    fi
    local waited=0
    until docker info >/dev/null 2>&1; do
      ((waited < 30)) || die "Docker is installed but not running. Start it and run this again."
      sleep 1
      waited=$((waited + 1))
    done
  fi
  docker compose version >/dev/null 2>&1 || die "the Docker Compose plugin is missing (package docker-compose-plugin)."
}

compose() { (cd "$DIR" && docker compose "$@" </dev/null); }

# ---- what gets installed ----------------------------------------------------------------------------------------------

# Puts what the wanted version needs in $DIR/src.new: the compose file, and to build also the code.
fetch_source() {
  local target="$DIR/src.new"
  rm -rf -- "$target"
  mkdir -p "$target"
  if ((!BUILD)); then
    curl -fsSL --retry 3 "https://raw.githubusercontent.com/$REPO/$REF/compose.yaml" -o "$target/compose.yaml" ||
      die "could not download compose.yaml from $REPO at $REF."
    return 0
  fi
  if [[ -n "$SOURCE" ]]; then
    [[ -d "$SOURCE" ]] || die "the code this installation was built from is gone: $SOURCE (use --build, --source or --tag)."
    tar -C "$SOURCE" --exclude=.git --exclude=node_modules --exclude=.next --exclude=data --exclude=projects-data --exclude=certs --exclude='.env*' --exclude=caplayground.local.env -cf - . | tar -C "$target" -xf -
  else
    step "Downloading $REPO ($REF)"
    curl -fsSL --retry 3 "https://codeload.github.com/$REPO/tar.gz/$REF" -o "$TMP/source.tar.gz" ||
      die "could not download $REPO at $REF."
    tar -xzf "$TMP/source.tar.gz" -C "$target" --strip-components=1
  fi
  [[ -f "$target/Dockerfile" && -f "$target/compose.yaml" && -f "$target/compose.build.yaml" ]] ||
    die "${SOURCE:-$REPO at $REF} has no Dockerfile and compose.build.yaml; choose a newer version."
}

prepare_data() {
  local data="$1"
  # Ownership of the whole folder is changed below: only a new, empty or CAPlayground data folder is taken.
  if [[ -d "$data" && -n "$(ls -A "$data")" && ! -e "$data/auth.sqlite" && ! -d "$data/projects" && ! -d "$data/imports" ]]; then
    die "$data holds other files; give --data-dir an empty folder or an existing CAPlayground data folder."
  fi
  mkdir -p "$data/imports"
  chown -R 1000:1000 "$data" # the user the server runs as inside the container
}

default_hosts() {
  local address="" name
  if command -v ip >/dev/null; then
    address="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1)"
  fi
  [[ -n "$address" ]] || address="$(hostname -I 2>/dev/null | awk '{print $1}')"
  name="$( (hostname -s 2>/dev/null || cat /etc/hostname) | tr -cd 'A-Za-z0-9-' | tr 'A-Z' 'a-z')"
  local list="$address"
  [[ -z "$name" || "$name" == localhost ]] || list="${list:+$list,}$name,$name.local"
  printf '%s' "$list"
}

random_token() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }

# First time: every setting. Later: only what was asked for on the command line, and anything a newer version needs.
write_env() {
  local fresh=0
  [[ -f "$DIR/.env" ]] || fresh=1
  if ((fresh)); then
    printf '# CAPlayground server settings. Change them here, then: cd %s && docker compose up -d\n' "$DIR" >"$DIR/.env"
    chmod 600 "$DIR/.env"
    set_env AUTH_STARTUP_ADMIN false # the owner is created in the browser, so no password is printed into Docker's logs
    set_env AUTH_SETUP_TOKEN "$(random_token)"
  fi
  [[ -z "$PORT" ]] || set_env CAP_PORT "$PORT"
  [[ -z "$HTTP_PORT" ]] || set_env CAP_HTTP_PORT "$HTTP_PORT"
  [[ -n "$(get_env CAP_PORT)" ]] || set_env CAP_PORT 3443
  [[ -n "$(get_env CAP_HTTP_PORT)" ]] || set_env CAP_HTTP_PORT 3000
  if [[ -n "$HOSTS" ]]; then
    set_env CAP_TLS_NAMES "$HOSTS"
  elif [[ -z "$(get_env CAP_TLS_NAMES)" ]]; then
    set_env CAP_TLS_NAMES "$(default_hosts)"
    [[ -n "$(get_env CAP_TLS_NAMES)" ]] || warn "no network address found; set CAP_TLS_NAMES in $DIR/.env so that other devices can connect."
  fi
  set_env CAP_DATA_DIR "$DATA_DIR"
  local key
  if ((BUILD)); then
    unset_env CAP_IMAGE
    set_env CAP_BUILD 1
    set_env COMPOSE_FILE compose.yaml:compose.build.yaml
    set_env CAP_SOURCE_DIR ./src
    if [[ -n "$SOURCE" ]]; then set_env CAP_BUILD_FROM "$SOURCE"; else unset_env CAP_BUILD_FROM; fi
    # For machines that build behind a mirror or a proxy.
    for key in CAP_NODE_IMAGE CAP_BUILD_NETWORK; do
      [[ -z "${!key:-}" ]] || set_env "$key" "${!key}"
    done
  else
    set_env CAP_IMAGE "$IMAGE"
    for key in CAP_BUILD CAP_BUILD_FROM COMPOSE_FILE CAP_SOURCE_DIR; do unset_env "$key"; done
  fi
  unset_env CAP_REF # written by the first version of this script
  if [[ "$REF" == "$DEFAULT_REF" ]]; then unset_env CAP_SOURCE_REF; else set_env CAP_SOURCE_REF "$REF"; fi
}

build_or_pull() {
  if ((BUILD)); then
    step "Building the image (a few minutes the first time)"
    compose build --pull
  else
    step "Fetching the image $IMAGE"
    compose pull
  fi
}

# Healthy when the server answers and its account database can be used.
wait_healthy() {
  local port bind url waited=0
  port="$(get_env CAP_PORT)"
  bind="$(get_env CAP_BIND)"
  [[ -n "$bind" && "$bind" != 0.0.0.0 && "$bind" != :: ]] || bind=127.0.0.1
  [[ "$bind" != *:* ]] || bind="[$bind]"
  url="https://$bind:$port/api/auth/status"
  while ((waited < HEALTH_SECONDS)); do
    if STATUS="$(curl -ksf --noproxy '*' --max-time 5 "$url" 2>/dev/null)" && [[ "$STATUS" == *'"storageConfigured":true'* ]]; then return 0; fi
    sleep 2
    waited=$((waited + 2))
  done
  return 1
}

backup_data() {
  local data="$1" stamp
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$DIR/backups"
  chmod 700 "$DIR/backups" # holds the accounts and the certificate's private key
  BACKUP="$DIR/backups/data-$stamp.tar.gz"
  # imports/ is left out: the server only reads it, and it can be large.
  tar -C "$data" --exclude=./imports -czf "$BACKUP" .
  local old
  while IFS= read -r old; do rm -f -- "$old"; done < <(ls -1t "$DIR"/backups/data-*.tar.gz 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)))
}

restore_data() {
  local data="$1" aside
  aside="$DIR/backups/failed-upgrade-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$aside"
  # Everything but imports/ is put back as it was before the upgrade; the newer state is kept aside.
  find "$data" -mindepth 1 -maxdepth 1 ! -name imports -exec mv -t "$aside" -- {} +
  tar -C "$data" -xzf "$BACKUP"
  chown -R 1000:1000 "$data"
}

install_or_upgrade() {
  local upgrading=0
  if [[ -f "$DIR/$MARKER" ]]; then
    upgrading=1
  elif [[ -d "$DIR" && -n "$(ls -A "$DIR")" ]]; then
    die "$DIR is not empty and is not a CAPlayground installation; choose another --dir."
  fi

  # Settings of an existing installation apply unless the command line says otherwise.
  [[ -n "$REF" ]] || REF="$(get_env CAP_SOURCE_REF)"
  [[ -n "$REF" ]] || REF="$DEFAULT_REF"
  choose_image
  local previous_data
  previous_data="$(get_env CAP_DATA_DIR)"
  if [[ -n "$previous_data" && -n "$DATA_DIR" && "${DATA_DIR%/}" != "$previous_data" ]]; then
    die "the data folder is $previous_data. To move it, stop the server, move the folder and change CAP_DATA_DIR in $DIR/.env."
  fi
  DATA_DIR="${DATA_DIR:-${previous_data:-$DIR/data}}"
  DATA_DIR="${DATA_DIR%/}"

  local port http_port
  port="${PORT:-$(get_env CAP_PORT)}"
  http_port="${HTTP_PORT:-$(get_env CAP_HTTP_PORT)}"
  port="${port:-3443}"
  http_port="${http_port:-3000}"
  [[ "$port" != "$http_port" ]] || die "the HTTPS port and the plain port must differ."

  check_room
  if ((!upgrading)); then
    local candidate
    for candidate in "$port" "$http_port"; do
      ! port_busy "$candidate" || die "port $candidate is already in use; choose another with --port or --http-port."
    done
    confirm "Install CAPlayground into $DIR with data in $DATA_DIR?" || die "nothing was changed."
  fi
  ensure_docker

  if ((upgrading)) && [[ "$(cat "$DIR/$MARKER")" == ok ]]; then step "Upgrading the installation in $DIR"; else step "Installing to $DIR"; fi
  mkdir -p "$DIR"
  [[ -f "$DIR/$MARKER" ]] || : >"$DIR/$MARKER"
  prepare_data "$DATA_DIR"

  fetch_source
  # What was running, to go back to if the new version does not come up. The marker says "ok" once a version has run.
  local had_previous=0 old_image
  old_image="$(get_env CAP_IMAGE)"
  old_image="${old_image:-caplayground:local}"
  if [[ "$(cat "$DIR/$MARKER")" == ok && -d "$DIR/src" ]]; then
    had_previous=1
    cp -p -- "$DIR/.env" "$TMP/env.previous"
    cp -p -- "$DIR/compose.yaml" "$TMP/compose.previous"
    [[ ! -f "$DIR/compose.build.yaml" ]] || cp -p -- "$DIR/compose.build.yaml" "$TMP/compose.build.previous"
    # A tag can move to the new version when it is pulled or built, so the running image gets a second name.
    docker tag "$old_image" caplayground:previous 2>/dev/null || true
  fi
  rm -rf -- "$DIR/src.old"
  [[ ! -d "$DIR/src" ]] || mv -- "$DIR/src" "$DIR/src.old"
  mv -- "$DIR/src.new" "$DIR/src"
  cp -- "$DIR/src/compose.yaml" "$DIR/compose.yaml"
  rm -f -- "$DIR/compose.build.yaml"
  ((!BUILD)) || cp -- "$DIR/src/compose.build.yaml" "$DIR/compose.build.yaml"
  write_env

  if ! build_or_pull; then
    ((had_previous)) || die "the image could not be built or fetched; see the messages above. Run the installer again to retry."
    put_back_files
    die "the new version could not be built or fetched; the installed version was not touched."
  fi

  BACKUP=""
  if ((had_previous)); then
    step "Backing up the data"
    compose stop
    backup_data "$DATA_DIR"
    say "$BACKUP"
  fi

  step "Starting"
  if compose up -d --no-build --remove-orphans && wait_healthy; then
    echo ok >"$DIR/$MARKER"
    rm -rf -- "$DIR/src.old"
    report
    return 0
  fi

  compose logs --tail 40 >&2 || true
  if ((had_previous)); then
    step "The new version did not come up: going back"
    compose down || true
    put_back_files
    # An image named by digest cannot move; any other name is pointed back at what ran before.
    [[ "$old_image" == *@* ]] || docker tag caplayground:previous "$old_image"
    restore_data "$DATA_DIR"
    compose up -d --no-build && wait_healthy && die "upgrade failed; the previous version is running again with the data from before the upgrade."
    die "upgrade failed, and the previous version did not come back. The data from before it is in $BACKUP."
  fi
  die "the server did not come up. See the log above, or: cd $DIR && docker compose logs"
}

put_back_files() {
  rm -rf -- "$DIR/src"
  mv -- "$DIR/src.old" "$DIR/src"
  cp -p -- "$TMP/env.previous" "$DIR/.env"
  cp -p -- "$TMP/compose.previous" "$DIR/compose.yaml"
  rm -f -- "$DIR/compose.build.yaml"
  [[ ! -f "$TMP/compose.build.previous" ]] || cp -p -- "$TMP/compose.build.previous" "$DIR/compose.build.yaml"
}

report() {
  local port http_port names first token
  port="$(get_env CAP_PORT)"
  http_port="$(get_env CAP_HTTP_PORT)"
  names="$(get_env CAP_TLS_NAMES)"
  first="${names%%,*}"
  first="${first:-127.0.0.1}"
  [[ "$first" != *:* ]] || first="[$first]"
  token="$(get_env AUTH_SETUP_TOKEN)"

  step "CAPlayground is running"
  say "Open            https://$first:$port"
  [[ "$names" != *,* ]] || say "Also named      ${names#*,}"
  if [[ "${STATUS:-}" == *'"needsSetup":true'* && -n "$token" ]]; then
    say "First account   choose Get Started and enter this setup token:"
    say "                $token"
  fi
  say ""
  say "The certificate is self-signed. To trust it on a phone or computer, open"
  say "  http://$first:$http_port/ca.crt   and install it (iPhone: also switch it on under"
  say "  Settings > General > About > Certificate Trust Settings)."
  say ""
  say "Wallpapers      put .tendies or .ca files in $DATA_DIR/imports"
  if ((BUILD)); then say "Version         built on this server"; else say "Version         $IMAGE"; fi
  say "Settings        $DIR/.env"
  say "Data            $DATA_DIR"
  say "Logs            cd $DIR && docker compose logs -f"
  say "Upgrade         run this installer again"
  say "Reset password  cd $DIR && docker compose exec caplayground node /app/scripts/reset-admin.mjs"
  say "Uninstall       run this installer with --uninstall"
  say "Allow ports $port and $http_port through this machine's firewall if other devices cannot connect."
}

uninstall() {
  [[ -f "$DIR/$MARKER" ]] || die "there is no CAPlayground installation in $DIR."
  local data
  data="$(get_env CAP_DATA_DIR)"
  data="${data:-$DIR/data}"
  if ((PURGE)); then
    say "This deletes $DIR, including accounts, projects and backups."
    if [[ "$ASSUME_YES" != 1 ]]; then
      local typed=""
      { exec 3</dev/tty; } 2>/dev/null || die "there is no terminal to ask on; run again with --yes."
      printf 'Type %s to confirm: ' "$DIR" >/dev/tty
      read -r typed <&3 || true
      exec 3<&-
      [[ "$typed" == "$DIR" ]] || die "nothing was changed."
    fi
  else
    confirm "Remove the CAPlayground server from $DIR (settings and data stay)?" || die "nothing was changed."
  fi

  if command -v docker >/dev/null; then
    ensure_docker
    [[ ! -f "$DIR/compose.yaml" ]] || compose down --remove-orphans
    local image
    image="$(get_env CAP_IMAGE)"
    docker image rm caplayground:local caplayground:previous ${image:+"$image"} >/dev/null 2>&1 || true
  fi
  if ((PURGE)); then
    rm -rf -- "$DIR"
    case "$data/" in
      "$DIR"/*) say "Removed, data included." ;;
      *) say "Removed. The data folder is outside $DIR and was left: $data" ;;
    esac
  else
    say "Removed. Settings and data are still in $DIR; run the installer again to bring the server back."
  fi
}

main() {
  parse_args "$@"
  check_args
  check_machine
  TMP="$(mktemp -d)"
  trap cleanup EXIT
  trap 'unexpected "$LINENO" "$BASH_COMMAND"' ERR
  if ((UNINSTALL)); then uninstall; else install_or_upgrade; fi
}

# In braces, so that a download cut short is a syntax error rather than half an installation. CAP_SOURCE_ONLY loads the
# functions without running them (tests).
{
  if [[ -z "${CAP_SOURCE_ONLY:-}" ]]; then main "$@"; fi
}
