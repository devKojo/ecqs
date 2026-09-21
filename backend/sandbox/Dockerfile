FROM node:20-slim

# Adds JDK + Maven (for pom.xml projects) and a Go toolchain (for go.mod
# projects) so the language-aware dynamic test detector (dynamic-test-detector.ts)
# can actually run tests for those ecosystems, not just Node's npm test.
# Gradle deliberately has NO bundled system install here - only a repo's own
# ./gradlew wrapper is ever invoked (a repo with no wrapper reports
# NOT_SUPPORTED rather than the sandbox silently picking a possibly
# incompatible Gradle version). This is a real image-size/build-time
# tradeoff versus the previous Node-only image.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates python3 python3-pip \
        default-jdk maven golang-go \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir --break-system-packages pytest

RUN useradd --create-home --uid 10001 sandbox
USER sandbox
WORKDIR /workspace
