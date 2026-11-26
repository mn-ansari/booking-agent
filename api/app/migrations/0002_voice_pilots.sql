CREATE TABLE voice_pilots (
    salon uuid NOT NULL REFERENCES salons,
    route text NOT NULL,
    tested_at timestamptz NOT NULL DEFAULT now(),
    approved_at timestamptz,
    PRIMARY KEY (salon, route)
);
