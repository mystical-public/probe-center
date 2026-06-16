FROM golang:1.18-alpine AS builder
ENV GOPROXY=https://goproxy.cn,direct
ENV CGO_ENABLED=0
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN go build -o probe-center .

FROM alpine:3.18
RUN apk add --no-cache tzdata ca-certificates git openssh-client \
    && cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime
COPY --from=builder /usr/local/go /usr/local/go
ENV PATH="/usr/local/go/bin:${PATH}" \
    CGO_ENABLED=0 \
    GOCACHE=/tmp/go-build \
    GOMODCACHE=/tmp/go-mod
WORKDIR /app
COPY --from=builder /app/probe-center .
COPY --from=builder /app/static ./static
EXPOSE 8081
CMD ["./probe-center"]
