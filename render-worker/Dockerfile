FROM mcr.microsoft.com/playwright:v1.55.1-noble

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ffmpeg \
    libegl1 \
    libgl1 \
    libglvnd0 \
    libvulkan1 \
    vulkan-tools \
  && rm -rf /var/lib/apt/lists/*

ENV NVIDIA_VISIBLE_DEVICES=all
ENV NVIDIA_DRIVER_CAPABILITIES=all
ENV LD_LIBRARY_PATH=/usr/local/nvidia/lib64:/usr/local/nvidia/lib
ENV __GLX_VENDOR_LIBRARY_NAME=nvidia

RUN mkdir -p /usr/share/glvnd/egl_vendor.d /usr/share/vulkan/icd.d \
  && printf '{"file_format_version":"1.0.0","ICD":{"library_path":"libEGL_nvidia.so.0"}}\n' > /usr/share/glvnd/egl_vendor.d/10_nvidia.json \
  && printf '{"file_format_version":"1.0.0","ICD":{"library_path":"libGLX_nvidia.so.0","api_version":"1.3.277"}}\n' > /usr/share/vulkan/icd.d/nvidia_icd.json

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY worker.mjs upload.mjs ./

ENV NODE_ENV=production
ENV CONTAINER_MODE=1
ENV PORT=8080
ENV USE_FFMPEG=1

EXPOSE 8080

CMD ["node", "worker.mjs"]
