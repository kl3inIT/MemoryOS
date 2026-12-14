-- #1055: a PaddleOCR-VL connection may name a catalog model that reads its chart and picture blocks. Null leaves
-- those blocks without text, as before; removing the model turns the step off rather than the connection.
ALTER TABLE ocr_connection ADD COLUMN figure_model_configuration_id UUID
    REFERENCES model_configuration(id) ON DELETE SET NULL;
ALTER TABLE ocr_connection ADD CONSTRAINT ocr_connection_figure_model
    CHECK (figure_model_configuration_id IS NULL OR provider = 'PADDLEOCR_VL');
