<?php

declare(strict_types=1);

final class StartupConfig
{
    /**
     * @return array{order:int|null,up:int|null,down:int|null,raw:string}
     */
    public static function parse(?string $startup): array
    {
        $result = [
            'order' => null,
            'up' => null,
            'down' => null,
            'raw' => $startup ?? '',
        ];

        if ($startup === null || trim($startup) === '') {
            return $result;
        }

        foreach (explode(',', $startup) as $part) {
            $part = trim($part);
            if (ctype_digit($part)) {
                $result['order'] = (int) $part;
            } elseif (preg_match('/^(order|up|down)=(\d+)$/D', $part, $matches)) {
                $result[$matches[1]] = (int) $matches[2];
            }
        }

        return $result;
    }

    public static function build(?int $order, ?int $up, ?int $down): string
    {
        $parts = [];

        if ($order !== null) {
            $parts[] = 'order=' . max(0, $order);
        }

        if ($up !== null) {
            $parts[] = 'up=' . max(0, $up);
        }

        if ($down !== null) {
            $parts[] = 'down=' . max(0, $down);
        }

        return implode(',', $parts);
    }
}
