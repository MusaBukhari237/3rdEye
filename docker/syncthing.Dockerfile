FROM syncthing/syncthing:2.1.7

RUN apk add --no-cache python3 \
    && mkdir -p /var/syncthing/config /vault \
    && chown -R 1000:1000 /var/syncthing /vault
COPY --chmod=0555 docker/syncthing-entrypoint.py /usr/local/bin/syncthing-entrypoint.py

ENV STGUIADDRESS=127.0.0.1:8384
USER 1000:1000
ENTRYPOINT ["python3", "/usr/local/bin/syncthing-entrypoint.py"]
