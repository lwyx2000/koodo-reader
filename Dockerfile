# 前端运行时镜像：静态产物由 Jenkins 在构建阶段 npm build 生成并放到 build/，
# 这里只负责用 nginx 托管 + 反代 /api，避免容器内 npm install 受网络波动影响。
FROM nginx:alpine
COPY build/ /usr/share/nginx/html/
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
