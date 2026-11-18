FROM node:20-slim

# Adds JDK + Maven (for pom.xml projects) and a Go toolchain (for go.mod
# projects) so the language-aware dynamic test detector (dynamic-test-detector.ts)
# can actually run tests for those ecosystems, not just Node's npm test.
# Gradle deliberately has NO bundled system install here - only a repo's own
# ./gradlew wrapper is ever invoked (a repo with no wrapper reports
# NOT_SUPPORTED rather than the sandbox silently picking a possibly
# incompatible Gradle version). build-essential (gcc/g++) is here for the
# Workspace snippet runner's C/C++ support (docker-sandbox.ts's
# SNIPPET_RUNTIMES) - same image, since it's the one Docker builds/reuses for
# both flows. This is a real, cumulative image-size/build-time tradeoff versus
# the original Node-only image - each language added here grows every future
# build and cold `docker pull`.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates python3 python3-pip \
        default-jdk maven build-essential wget php-cli\
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir --break-system-packages pytest
RUN npm install -g tsx

# Go toolchain installed from the official upstream tarball rather than the
# apt `golang-go` package - that package pulls in a golang-*-src Debian
# source archive that this network's AV-scanning proxy has repeatedly
# failed to scan ("av_unscannable"), reliably breaking the build partway
# through a many-minutes-long apt install. A single upstream tarball avoids
# that dependency entirely and is a much smaller, faster download besides.
ENV PATH="/usr/local/go/bin:${PATH}"
RUN wget -q https://go.dev/dl/go1.22.5.linux-amd64.tar.gz -O /tmp/go.tar.gz \
    && tar -C /usr/local -xzf /tmp/go.tar.gz \
    && rm /tmp/go.tar.gz

# .NET SDK for the Workspace snippet runner's C# support - installed via
# Microsoft's official install script (no system package manager entry for
# the SDK on Debian) into a fixed path so it doesn't depend on any user's
# $HOME at build time.
ENV DOTNET_ROOT=/usr/share/dotnet
ENV PATH="${DOTNET_ROOT}:${PATH}"
RUN wget -q https://dot.net/v1/dotnet-install.sh -O /tmp/dotnet-install.sh \
    && chmod +x /tmp/dotnet-install.sh \
    && /tmp/dotnet-install.sh --channel 8.0 --install-dir /usr/share/dotnet \
    && rm /tmp/dotnet-install.sh

# Pre-compiled Go standard library. `go run` on an empty cache recompiles every std package the snippet imports, which
# took 20-26 s of the 30 s snippet limit on one CPU, and the snippet's tmpfs starts empty on every run. The cache is baked
# in here and runSnippet copies it into the run's GOCACHE first, so a typical Go snippet builds in about a second.
RUN mkdir -p /opt/go-cache /tmp/gowarm && cd /tmp/gowarm && echo 'package main; import ("bufio"; "bytes"; "container/heap"; "context"; "encoding/json"; "errors"; "flag"; "fmt"; "io"; "log"; "math"; "math/rand"; "os"; "path/filepath"; "regexp"; "sort"; "strconv"; "strings"; "sync"; "sync/atomic"; "text/tabwriter"; "time"; "unicode"; "unicode/utf8"); func main() { _ = bufio.NewReader; _ = bytes.NewBuffer; _ = heap.Init; _ = context.Background; _ = json.Marshal; _ = errors.New; _ = flag.Parse; fmt.Println(); _ = io.EOF; _ = log.Println; _ = math.Pi; _ = rand.Int; _ = os.Args; _ = filepath.Join; _ = regexp.MustCompile; sort.Ints(nil); _ = strconv.Itoa; _ = strings.ToUpper; var _ sync.Mutex; var _ atomic.Int32; _ = tabwriter.NewWriter; _ = time.Now; _ = unicode.IsUpper; _ = utf8.RuneLen }' > main.go && GOCACHE=/opt/go-cache go build -o /dev/null main.go && chmod -R a+rX /opt/go-cache && rm -rf /tmp/gowarm

RUN useradd --create-home --uid 10001 sandbox
RUN chown -R sandbox:sandbox /usr/share/dotnet
USER sandbox
WORKDIR /workspace
