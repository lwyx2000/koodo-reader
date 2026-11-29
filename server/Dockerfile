FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    PORT=8102

WORKDIR /app
COPY server.py /app/server.py

# ISBN 查询优先用 isbnlib（OpenLibrary）。装不上的话 server.py 里有等价的
# 原生 HTTP 实现，服务照常工作，所以这里失败不阻塞构建。
# setuptools<81：isbnlib 3.10 还依赖 pkg_resources，新版 setuptools 已移除。
RUN pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple \
        "isbnlib==3.10.14" "setuptools<81" \
    || echo "isbnlib 安装失败，将使用内置 OpenLibrary 请求实现"

RUN mkdir -p /data/covers

EXPOSE 8102
CMD ["python", "-u", "server.py"]
