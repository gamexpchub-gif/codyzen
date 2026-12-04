# CodyZen Runner — Docker CLI দিয়ে sandbox কন্টেইনার চালায়।
# অফিসিয়াল Python image-এর ওপর শুধু Docker CLI (আর image বানানোর buildx) বসানো।
FROM docker:29-cli AS dockercli

FROM python:3.12-slim
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=dockercli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx

WORKDIR /app
COPY runner/requirements.txt runner/requirements.txt
RUN pip install --no-cache-dir -r runner/requirements.txt
COPY runner/ runner/

EXPOSE 8001
CMD ["python3", "-m", "uvicorn", "runner.main:app", "--host", "0.0.0.0", "--port", "8001"]
