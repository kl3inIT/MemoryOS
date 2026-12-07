FROM quay.io/docling-project/docling-serve-cpu:v1.41.0@sha256:01150ae379e663bfd8667a499d056f0ec6464fc2952c5ca01f7af58216239453

USER 0
RUN dnf install -y --nodocs --setopt=install_weak_deps=False tesseract-langpack-vie-4.1.0-3.el9 \
    && dnf clean all
COPY --chmod=755 tesseract /usr/local/bin/tesseract
COPY --chown=1001:0 memoryos_docling /opt/app-root/src/memoryos_docling
ENV PYTHONDONTWRITEBYTECODE=1
USER 1001
CMD ["python", "-m", "memoryos_docling"]
