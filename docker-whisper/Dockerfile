# whisper.cpp is compiled inside the image: no third-party code on the host.
# Default: CPU only, on bookworm. WHISPER_GPU=vulkan adds the Vulkan backend (Mesa RADV at runtime); bookworm's Vulkan
# headers are too old for it (no vk::LayerSettingEXT), so pass BASE=debian:trixie-slim along (README).
ARG BASE=debian:bookworm-slim
FROM $BASE AS build
ARG WHISPER_GPU=
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential cmake git ca-certificates ${WHISPER_GPU:+libvulkan-dev glslc spirv-headers} && rm -rf /var/lib/apt/lists/*
ARG WHISPER_REF=c44b60b
RUN git clone https://github.com/ggml-org/whisper.cpp /src && cd /src \
 && git checkout "$WHISPER_REF" \
 && cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF ${WHISPER_GPU:+-DGGML_VULKAN=ON} \
 && cmake --build build -j"$(nproc)" --target whisper-cli

FROM $BASE
ARG WHISPER_GPU=
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ffmpeg \
      ${WHISPER_GPU:+libvulkan1 mesa-vulkan-drivers} && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/build/bin/whisper-cli /usr/local/bin/
WORKDIR /w
